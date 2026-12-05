import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ClientContext, Result } from 'iovalkey';
import { Gamemode, MapLobbyPlayerCount } from '@momentum/constants';
import { PlayerStatusDto, WsResponseDto } from '../../dto';
import { ValkeyService } from '../valkey/valkey.service';
import {
  isNewerConnection,
  WebsocketService
} from '../websockets/websocket.service';
import { AuthenticatedWebSocket } from '../websockets/websocket.adapter';

/**
 * Tracks which Steam lobby each connected game client is in, which map they're
 * on, and which lobby member they're spectating.
 *
 * Lobbies live entirely in Steam; the backend only knows what clients report
 * over the game WebSocket. That's enough to message everyone in a lobby or on a
 * map, and to count the players in each map's lobbies without relying on
 * Steam's lobby search, which doesn't reliably return every lobby.
 *
 * State is kept in Valkey so every worker sees it, but each entry is owned by
 * the connection that reported it. Closing that connection removes the entry,
 * and while it stays open its worker keeps refreshing the entry's expiry, so a
 * worker that dies without running close handlers leaves state behind for at
 * most {@link STATUS_TTL_SECONDS}.
 *
 * Only the user's newest connection (see {@link isNewerConnection}) may write.
 * A replaced connection stays open until its worker hears it's been replaced,
 * and can't be allowed to overwrite the new one's state in the meantime. So
 * clearing an entry leaves behind who owned it, until the entry expires, to
 * fence off those late writes even after the user has left their lobby.
 */
@Injectable()
export class PlayerStatusService implements OnModuleInit {
  private readonly logger = new Logger(PlayerStatusService.name);

  /**
   * Statuses reported by connections on this worker, which this worker is
   * responsible for refreshing.
   *
   * Always updated before writing to Valkey: all of a worker's commands share
   * one Valkey connection and so execute in the order they're sent, meaning a
   * refresh can never land after a newer write and reinstate an old status.
   */
  private readonly localStatuses = new Map<number, LocalStatus>();

  /** Which slice of {@link localStatuses} the next refresh tick handles. */
  private refreshBucket = 0;

  /**
   * Recent map player counts per gamemode. Every client asking gets the same
   * answer, so this stops each request costing a Valkey round trip per active
   * map. Holds the pending promise so concurrent misses share one fetch.
   */
  private readonly mapCountsCache = new Map<
    Gamemode,
    { expiresAt: number; counts: Promise<MapLobbyPlayerCount[]> }
  >();

  constructor(
    private readonly valkey: ValkeyService,
    private readonly wsService: WebsocketService
  ) {}

  onModuleInit() {
    // Sent as EVALSHA, so the script body only crosses the wire when Valkey
    // doesn't have it cached yet.
    this.valkey.defineCommand('writePlayerStatus', {
      numberOfKeys: 1,
      lua: WRITE_STATUS_SCRIPT
    });
  }

  //#region Game WebSocket

  /**
   * Set the lobby and map the client is in, replacing whatever it reported
   * before.
   */
  async updateStatus(
    client: AuthenticatedWebSocket,
    status: PlayerStatusDto
  ): Promise<null> {
    const { userID, connectionID, connectedAt } = client;

    // A stale connection's write is rejected by Valkey, which the check below
    // then undoes. Don't let it displace a newer one's status meanwhile.
    if (!this.hasNewerLocalStatus(client)) {
      this.localStatuses.set(userID, { connectionID, connectedAt, status });
    }
    const written = await this.writeStatus(client, status, Ownership.ANY);
    if (
      !written &&
      this.localStatuses.get(userID)?.connectionID === connectionID
    ) {
      this.localStatuses.delete(userID);
    }

    this.logger.debug(
      `updateStatus: (userID=${userID}, lobbyID=${status.lobbyID}, isMapLobby=${status.isMapLobby}, mapID=${status.mapID}, gamemode=${status.gamemode}, spectatingSteamID=${status.spectatingSteamID})`
    );
    return null;
  }

  /**
   * Clear the client's status, after it has left its lobby while not on a map,
   * or left the map while not in a lobby.
   */
  async clearStatus(client: AuthenticatedWebSocket): Promise<null> {
    const { userID } = client;

    if (!this.hasNewerLocalStatus(client)) {
      this.localStatuses.delete(userID);
    }
    await this.writeStatus(client, null, Ownership.ANY);

    this.logger.debug(`clearStatus: (userID=${userID})`);
    return null;
  }

  /**
   * Clear the client's lobby when its connection closes, unless another
   * connection for the same user has since taken it over.
   */
  async handleDisconnect(client: AuthenticatedWebSocket): Promise<void> {
    const { userID, connectionID } = client;

    if (this.localStatuses.get(userID)?.connectionID === connectionID) {
      this.localStatuses.delete(userID);
    }

    try {
      await this.writeStatus(client, null, Ownership.OWNED);
    } catch (error) {
      // Nothing awaits this, and the TTL reaps the entry regardless.
      this.logger.error(
        `handleDisconnect: failed to clear player status (userID=${userID})`,
        error
      );
    }
  }

  /**
   * Number of players in each map's lobbies for a gamemode. Maps with nobody
   * in them are omitted.
   *
   * Cached for {@link MAP_COUNTS_CACHE_MS}, so may lag behind lobby changes by
   * up to that long.
   */
  async getMapPlayerCounts(
    gamemode: Gamemode
  ): Promise<{ gamemode: Gamemode; counts: MapLobbyPlayerCount[] }> {
    const now = Date.now();

    let cached = this.mapCountsCache.get(gamemode);
    if (!cached || cached.expiresAt <= now) {
      const entry = {
        expiresAt: now + MAP_COUNTS_CACHE_MS,
        counts: this.fetchMapPlayerCounts(gamemode, now)
      };
      // Don't keep serving a failure until the entry expires.
      entry.counts.catch(() => {
        if (this.mapCountsCache.get(gamemode) === entry) {
          this.mapCountsCache.delete(gamemode);
        }
      });
      this.mapCountsCache.set(gamemode, entry);
      cached = entry;
    }

    return { gamemode, counts: await cached.counts };
  }

  private async fetchMapPlayerCounts(
    gamemode: Gamemode,
    now: number
  ): Promise<MapLobbyPlayerCount[]> {
    const mapIDs = await this.valkey.zrangebyscore(
      activeMapsKey(gamemode),
      `(${now}`,
      '+inf'
    );
    if (mapIDs.length === 0) return [];

    const pipeline = this.valkey.pipeline();
    for (const mapID of mapIDs) {
      pipeline.zcount(mapMembersKey(gamemode, mapID), `(${now}`, '+inf');
    }
    const results = await pipeline.exec();

    return mapIDs
      .map((mapID, i) => ({
        mapID: Number(mapID),
        count: Number(results[i][1])
      }))
      .filter(({ count }) => count > 0);
  }

  //#endregion

  //#region Queries

  /**
   * The lobby and map a user is currently in, if they're connected and in
   * either.
   */
  async getStatus(userID: number): Promise<PlayerStatusDto | null> {
    return parseStoredStatus(await this.valkey.hgetall(userKey(userID)));
  }

  /**
   * Statuses of every connected user in a lobby.
   */
  async getLobbyMemberStatuses(
    lobbyID: string
  ): Promise<{ userID: number; status: PlayerStatusDto }[]> {
    const members = await this.getLobbyMembers(lobbyID);
    if (members.length === 0) return [];

    const pipeline = this.valkey.pipeline();
    for (const userID of members) {
      pipeline.hgetall(userKey(userID));
    }
    const results = await pipeline.exec();

    return members.flatMap((userID, i) => {
      const [error, stored] = results[i];
      const status = error
        ? null
        : parseStoredStatus(stored as Record<string, string>);
      // Left between the two reads
      return status?.lobbyID === lobbyID ? [{ userID, status }] : [];
    });
  }

  /**
   * IDs of every connected user on a map in a gamemode, whether in a lobby or
   * not.
   */
  async getMapPlayers(gamemode: Gamemode, mapID: number): Promise<number[]> {
    const players = await this.valkey.zrangebyscore(
      onMapKey(gamemode, mapID),
      `(${Date.now()}`,
      '+inf'
    );
    return players.map(Number);
  }

  /**
   * IDs of every connected user in a lobby.
   */
  async getLobbyMembers(lobbyID: string): Promise<number[]> {
    const members = await this.valkey.zrangebyscore(
      lobbyMembersKey(lobbyID),
      `(${Date.now()}`,
      '+inf'
    );
    return members.map(Number);
  }

  /**
   * Send a message to every connected user in a lobby.
   */
  async broadcastToLobby<T>(
    lobbyID: string,
    message: WsResponseDto<T>,
    { excludeUserID }: { excludeUserID?: number } = {}
  ): Promise<void> {
    let recipients = await this.getLobbyMembers(lobbyID);
    if (excludeUserID !== undefined) {
      recipients = recipients.filter((id) => id !== excludeUserID);
    }
    if (recipients.length > 0) {
      this.wsService.broadcastToUsers(recipients, message);
    }
  }

  //#endregion

  //#region Storage

  /** Whether a newer connection than the client's has a local status. */
  private hasNewerLocalStatus(client: AuthenticatedWebSocket): boolean {
    const local = this.localStatuses.get(client.userID);
    return !!local && isNewerConnection(local, client);
  }

  /**
   * Atomically replace a user's status (or clear it, if `status` is null),
   * moving them between the lobby/map indexes as needed.
   *
   * Does nothing if `ownership` doesn't allow the client's connection to
   * replace the user's current status, or if a newer connection has written
   * one since. Returns whether anything was written.
   */
  private async writeStatus(
    client: Connection & { userID: number },
    status: PlayerStatusDto | null,
    ownership: Ownership
  ): Promise<boolean> {
    const result = await this.valkey.writePlayerStatus(
      ...writeStatusArgs(client.userID, client, status, ownership)
    );
    return result === 1;
  }

  /**
   * Re-write the statuses in this tick's slice of those owned by connections
   * on this worker, pushing back their expiry. Statuses another connection has
   * taken over are forgotten, and ones Valkey has lost (e.g. by restarting
   * without persistence) are restored, as clients only report changes.
   *
   * Users are split into slices by ID so each tick sends a fraction of the
   * worker's statuses, rather than all of them landing on Valkey at once. Each
   * slice comes round once per {@link REFRESH_INTERVAL_MS}.
   */
  @Cron(CronExpression.EVERY_5_SECONDS)
  private async refreshLocalStatuses(): Promise<void> {
    const bucket = this.refreshBucket;
    this.refreshBucket = (bucket + 1) % REFRESH_BUCKETS;

    const entries = [...this.localStatuses].filter(
      ([userID]) => userID % REFRESH_BUCKETS === bucket
    );
    if (entries.length === 0) return;

    const pipeline = this.valkey.pipeline();
    for (const [userID, { connectionID, connectedAt, status }] of entries) {
      pipeline.writePlayerStatus(
        ...writeStatusArgs(
          userID,
          { connectionID, connectedAt },
          status,
          Ownership.OWNED_OR_NONE
        )
      );
    }

    let results: [Error | null, unknown][];
    try {
      results = await pipeline.exec();
    } catch (error) {
      this.logger.error('refreshLocalStatuses: failed to refresh', error);
      return;
    }

    for (const [i, [userID, { connectionID }]] of entries.entries()) {
      const [error, written] = results[i];
      if (error) {
        this.logger.error(
          `refreshLocalStatuses: failed to refresh (userID=${userID})`,
          error
        );
      } else if (
        written !== 1 &&
        this.localStatuses.get(userID)?.connectionID === connectionID
      ) {
        this.localStatuses.delete(userID);
      }
    }
  }

  //#endregion
}

/** Whose status a write may replace. Values are checked by WRITE_STATUS_SCRIPT. */
enum Ownership {
  /**
   * Anyone's older than the connection, as it's reporting where its user is
   * now.
   */
  ANY = 0,
  /** Only the connection's own. */
  OWNED = 1,
  /** The connection's own, or nobody's. */
  OWNED_OR_NONE = 2
}

type Connection = Pick<AuthenticatedWebSocket, 'connectionID' | 'connectedAt'>;

interface LocalStatus extends Connection {
  status: PlayerStatusDto;
}

//#region Valkey Keys

/**
 * How long a status survives without being refreshed. Only matters if a worker
 * dies without closing its connections; otherwise a close removes it directly.
 */
const STATUS_TTL_SECONDS = 3 * 60;

/** How often each status is refreshed. */
const REFRESH_INTERVAL_MS = 60_000;

/** How often a slice of the statuses is refreshed, as in refreshLocalStatuses's cron. */
const REFRESH_TICK_MS = 5000;

const REFRESH_BUCKETS = REFRESH_INTERVAL_MS / REFRESH_TICK_MS;

const MAP_COUNTS_CACHE_MS = 5000;

// The index sets are sorted sets scored by each entry's expiry time (ms), as
// sorted set members can't expire individually.

/** Sorted set of user IDs in a lobby. */
const LOBBY_MEMBERS_PREFIX = 'playerstatus:members:';
/** Sorted set of user IDs in a map's lobbies, suffixed `<gamemode>:<mapID>`. */
const MAP_MEMBERS_PREFIX = 'playerstatus:map:';
/** Sorted set of map IDs with anyone in their lobbies, suffixed `<gamemode>`. */
const ACTIVE_MAPS_PREFIX = 'playerstatus:maps:';
/**
 * Sorted set of user IDs on a map, in any lobby or none, suffixed
 * `<gamemode>:<mapID>`.
 */
const ON_MAP_PREFIX = 'playerstatus:onmap:';

/**
 * Hash of the user's status, plus the connection that owns it. Outlives
 * the status itself, with only the owner left, as described on
 * {@link PlayerStatusService}.
 */
function userKey(userID: number): string {
  return `playerstatus:user:${userID}`;
}

function lobbyMembersKey(lobbyID: string): string {
  return LOBBY_MEMBERS_PREFIX + lobbyID;
}

function mapMembersKey(gamemode: Gamemode, mapID: number | string): string {
  return `${MAP_MEMBERS_PREFIX}${gamemode}:${mapID}`;
}

function activeMapsKey(gamemode: Gamemode): string {
  return ACTIVE_MAPS_PREFIX + gamemode;
}

function onMapKey(gamemode: Gamemode, mapID: number | string): string {
  return `${ON_MAP_PREFIX}${gamemode}:${mapID}`;
}

function parseStoredStatus(
  stored: Record<string, string> | null
): PlayerStatusDto | null {
  if (!stored?.lobbyID && !stored?.mapID) return null;

  return {
    lobbyID: stored.lobbyID || undefined,
    isMapLobby: stored.isMapLobby === '1',
    mapID: stored.mapID ? Number(stored.mapID) : undefined,
    gamemode: stored.gamemode ? Number(stored.gamemode) : undefined,
    ...(stored.spectatingSteamID && {
      spectatingSteamID: stored.spectatingSteamID
    })
  };
}

function writeStatusArgs(
  userID: number,
  { connectionID, connectedAt }: Connection,
  status: PlayerStatusDto | null,
  ownership: Ownership
): [string, ...(string | number)[]] {
  const now = Date.now();
  return [
    userKey(userID),
    userID,
    connectionID,
    connectedAt,
    ownership,
    status?.lobbyID ?? '',
    status?.isMapLobby ? 1 : 0,
    status?.mapID ?? '',
    status?.gamemode ?? '',
    status?.spectatingSteamID ?? '',
    now + STATUS_TTL_SECONDS * 1000,
    STATUS_TTL_SECONDS,
    now
  ];
}

/**
 * KEYS[1]: user key
 * ARGV: userID, connectionID, connectedAt (ms), ownership (see Ownership),
 *       lobbyID (or ''), isMapLobby (1/0), mapID (or ''), gamemode (or ''),
 *       spectatingSteamID (or ''), expiresAt (ms), ttl (s), now (ms)
 *
 * Clears the status if both lobbyID and mapID are ''.
 *
 * Connections are ordered by connectedAt, then connectionID, as in
 * isNewerConnection.
 *
 * Expired members are pruned from each index set it adds to. Readers already
 * ignore them, but a set that keeps being written to never expires as a whole,
 * so would otherwise hold every member that dropped out without a clean close.
 *
 * The index keys are built inside the script rather than passed in KEYS, which
 * is fine on standalone Valkey but would need changing for Valkey Cluster.
 */
const WRITE_STATUS_SCRIPT = `
local userKey = KEYS[1]
local userID, connectionID, connectedAt, ownership = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local lobbyID, isMapLobby, mapID, gamemode = ARGV[5], ARGV[6], ARGV[7], ARGV[8]
local spectatingSteamID = ARGV[9]
local expiresAt, ttl, now = ARGV[10], ARGV[11], ARGV[12]

local old = redis.call('HMGET', userKey, 'connectionID', 'connectedAt', 'lobbyID', 'isMapLobby', 'mapID', 'gamemode')
local owner = old[1]
if owner ~= connectionID then
  if ownership == '1' then
    return 0
  end
  if owner then
    if ownership == '2' then
      return 0
    end
    local ownerAt = tonumber(old[2]) or 0
    if ownerAt > tonumber(connectedAt)
      or (ownerAt == tonumber(connectedAt) and owner > connectionID) then
      return 0
    end
  end
end

if old[3] then
  redis.call('ZREM', '${LOBBY_MEMBERS_PREFIX}' .. old[3], userID)
end
if old[5] and old[6] then
  redis.call('ZREM', '${ON_MAP_PREFIX}' .. old[6] .. ':' .. old[5], userID)
  if old[4] == '1' then
    redis.call('ZREM', '${MAP_MEMBERS_PREFIX}' .. old[6] .. ':' .. old[5], userID)
  end
end

redis.call('DEL', userKey)
redis.call('HSET', userKey, 'connectionID', connectionID, 'connectedAt', connectedAt)
if lobbyID == '' and mapID == '' then
  redis.call('EXPIRE', userKey, ttl)
  return 1
end

redis.call('HSET', userKey, 'isMapLobby', isMapLobby)
if lobbyID ~= '' then
  redis.call('HSET', userKey, 'lobbyID', lobbyID)
end
if mapID ~= '' then
  redis.call('HSET', userKey, 'mapID', mapID, 'gamemode', gamemode)
end
if spectatingSteamID ~= '' then
  redis.call('HSET', userKey, 'spectatingSteamID', spectatingSteamID)
end
redis.call('EXPIRE', userKey, ttl)

if lobbyID ~= '' then
  local membersKey = '${LOBBY_MEMBERS_PREFIX}' .. lobbyID
  redis.call('ZADD', membersKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', membersKey, '-inf', now)
  redis.call('EXPIRE', membersKey, ttl)
end

if mapID ~= '' then
  local onMapKey = '${ON_MAP_PREFIX}' .. gamemode .. ':' .. mapID
  redis.call('ZADD', onMapKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', onMapKey, '-inf', now)
  redis.call('EXPIRE', onMapKey, ttl)
end

if isMapLobby == '1' and mapID ~= '' then
  local mapKey = '${MAP_MEMBERS_PREFIX}' .. gamemode .. ':' .. mapID
  redis.call('ZADD', mapKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', mapKey, '-inf', now)
  redis.call('EXPIRE', mapKey, ttl)

  local mapsKey = '${ACTIVE_MAPS_PREFIX}' .. gamemode
  redis.call('ZADD', mapsKey, 'GT', expiresAt, mapID)
  redis.call('ZREMRANGEBYSCORE', mapsKey, '-inf', now)
  redis.call('EXPIRE', mapsKey, ttl)
end

return 1
`;

//#endregion

declare module 'iovalkey' {
  interface RedisCommander<Context extends ClientContext> {
    /** {@link WRITE_STATUS_SCRIPT}, registered in {@link PlayerStatusService.onModuleInit}. */
    writePlayerStatus(
      userKey: string,
      ...args: (string | number)[]
    ): Result<number, Context>;
  }
}
