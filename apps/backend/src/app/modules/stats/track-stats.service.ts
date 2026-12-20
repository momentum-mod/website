import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit
} from '@nestjs/common';
import { ClientContext, Result } from 'iovalkey';
import { Prisma } from '@momentum/db';
import { Gamemode, TrackStats, TrackType } from '@momentum/constants';
import { EXTENDED_PRISMA_SERVICE } from '../database/db.constants';
import {
  ExtendedPrismaService,
  ExtendedPrismaServiceTransaction
} from '../database/prisma.extension';
import { ValkeyService } from '../valkey/valkey.service';
import { isFirstWorker } from '../../../clustered';
import {
  BufferedMapTime,
  BufferedTrackStats,
  bufferFieldPrefix,
  mapBufferFieldPrefix,
  MapTimeDelta,
  parseBuffer,
  TrackKey,
  TrackStatsDelta
} from './track-stats.util';

/**
 * Per-player play stats for tracks (`UserTrackStats`) and maps (`UserMapStats`,
 * `MapStats`). Changes are buffered per user in Valkey, then flushed on
 * disconnect, on completion, or by a sweep after {@link FLUSH_AFTER_MS}.
 *
 * `MapStats` plays and completions are derived from `UserTrackStats`, and
 * refreshed whenever a change could affect them.
 */
@Injectable()
export class TrackStatsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrackStatsService.name);

  private sweepInterval?: NodeJS.Timeout;

  /** Aggregated stats per map/gamemode, see {@link getTrackStats}. */
  private readonly trackStatsCache = new Map<
    string,
    { expiresAt: number; stats: Promise<TrackStats[]> }
  >();

  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService,
    private readonly valkey: ValkeyService
  ) {}

  onModuleInit() {
    this.valkey.defineCommand('bufferTrackStats', {
      numberOfKeys: 1,
      lua: BUFFER_SCRIPT
    });
    this.valkey.defineCommand('rebufferTrackStats', {
      numberOfKeys: 1,
      lua: REBUFFER_SCRIPT
    });

    if (isFirstWorker()) {
      this.sweepInterval = setInterval(
        () => void this.sweep(),
        SWEEP_INTERVAL_MS
      );
      this.sweepInterval.unref();
    }
  }

  onModuleDestroy() {
    clearInterval(this.sweepInterval);
  }

  //#region Buffering

  /**
   * Add changes to the user's buffered track stats, and run time to their time
   * on a map.
   */
  async buffer(
    userID: number,
    deltas: TrackStatsDelta[],
    mapTime?: MapTimeDelta
  ): Promise<void> {
    const args: (string | number)[] = mapTime
      ? [1, mapBufferFieldPrefix(mapTime.mapID), mapTime.time]
      : [0];
    for (const delta of deltas) {
      if (delta.attempts === 0 && delta.time === 0 && !delta.completed)
        continue;
      args.push(
        bufferFieldPrefix(delta),
        delta.attempts,
        delta.time,
        delta.completed ? 1 : 0
      );
    }
    if (args.length === 1) return;

    try {
      await this.valkey.bufferTrackStats(
        bufferKey(userID),
        Date.now(),
        ...args
      );
    } catch (error) {
      this.logger.error(`buffer: failed (userID=${userID})`, error);
    }
  }

  /**
   * Write everything buffered for the user to the DB.
   */
  async flush(userID: number): Promise<void> {
    const key = bufferKey(userID);

    let hash: Record<string, string>;
    try {
      // Read and delete atomically so concurrent flushes can't write the same changes
      const results = await this.valkey.multi().hgetall(key).del(key).exec();
      hash = results?.[0]?.[1] as Record<string, string>;
    } catch (error) {
      this.logger.error(`flush: failed to read (userID=${userID})`, error);
      return;
    }

    const { tracks, maps } = parseBuffer(hash ?? {});
    if (tracks.length === 0 && maps.length === 0) return;

    try {
      await this.writeToDb(userID, tracks, maps);
    } catch (error) {
      this.logger.error(
        `flush: failed to write, rebuffering (userID=${userID})`,
        error
      );
      await this.rebuffer(userID, hash);
    }
  }

  private async writeToDb(
    userID: number,
    tracks: BufferedTrackStats[],
    maps: BufferedMapTime[]
  ) {
    // One transaction, so a failure leaves nothing half written to rebuffer
    await this.db.$transaction(async (tx) => {
      const newPlayers = await this.writeTracks(tx, userID, tracks);
      await this.writeMaps(tx, userID, maps);

      const changed = new Set(newPlayers);
      for (const track of tracks) {
        if (track.trackType === TrackType.MAIN && track.completions > 0) {
          changed.add(track.mapID);
        }
      }
      await this.refreshMapStats(tx, [...changed]);
    });
  }

  /** Returns the maps the user had no stats on before. */
  private async writeTracks(
    tx: ExtendedPrismaServiceTransaction,
    userID: number,
    tracks: BufferedTrackStats[]
  ): Promise<number[]> {
    const col = <K extends keyof BufferedTrackStats>(k: K) =>
      tracks.map((track) => track[k]);

    const newMaps = await tx.$queryRaw<{ mapID: number }[]>`
      SELECT DISTINCT d.map AS "mapID"
      FROM unnest(${col('mapID')}::int[]) AS d(map)
      WHERE NOT EXISTS (
        SELECT 1 FROM "UserTrackStats" s
        WHERE s."userID" = ${userID} AND s."mapID" = d.map
      )
    `;

    // Skips maps deleted since buffering rather than failing on the foreign key
    await tx.$executeRaw`
      INSERT INTO "UserTrackStats" AS s (
        "userID", "mapID", "gamemode", "trackType", "trackNum",
        "attempts", "timePlayed", "completions",
        "firstCompletionDate", "firstCompletionAttempts", "firstCompletionTimePlayed",
        "lastPlayed"
      )
      SELECT
        ${userID}, d.map, d.gm, d.tt, d.tn, d.a, d.t, d.c,
        to_timestamp(d.fd / 1000.0) AT TIME ZONE 'UTC', d.fa, d.ft,
        to_timestamp(d.l / 1000.0) AT TIME ZONE 'UTC'
      FROM unnest(
        ${col('mapID')}::int[], ${col('gamemode')}::smallint[],
        ${col('trackType')}::smallint[], ${col('trackNum')}::smallint[],
        ${col('attempts')}::int[], ${col('time')}::bigint[],
        ${col('completions')}::int[], ${col('firstCompletionDate')}::bigint[],
        ${col('firstCompletionAttempts')}::int[], ${col('firstCompletionTime')}::bigint[],
        ${col('lastPlayed')}::bigint[]
      ) AS d(map, gm, tt, tn, a, t, c, fd, fa, ft, l)
      WHERE EXISTS (SELECT 1 FROM "MMap" m WHERE m.id = d.map)
      ON CONFLICT ("userID", "mapID", "gamemode", "trackType", "trackNum") DO UPDATE SET
        "attempts" = s."attempts" + EXCLUDED."attempts",
        "timePlayed" = s."timePlayed" + EXCLUDED."timePlayed",
        "completions" = s."completions" + EXCLUDED."completions",
        "firstCompletionDate" = COALESCE(s."firstCompletionDate", EXCLUDED."firstCompletionDate"),
        "firstCompletionAttempts" = CASE
          WHEN s."firstCompletionDate" IS NULL AND EXCLUDED."firstCompletionDate" IS NOT NULL
          THEN s."attempts" + EXCLUDED."firstCompletionAttempts"
          ELSE s."firstCompletionAttempts" END,
        "firstCompletionTimePlayed" = CASE
          WHEN s."firstCompletionDate" IS NULL AND EXCLUDED."firstCompletionDate" IS NOT NULL
          THEN s."timePlayed" + EXCLUDED."firstCompletionTimePlayed"
          ELSE s."firstCompletionTimePlayed" END,
        "lastPlayed" = GREATEST(s."lastPlayed", EXCLUDED."lastPlayed")
    `;

    return newMaps.map(({ mapID }) => mapID);
  }

  /** Add run time to the user's and maps' time played. */
  private async writeMaps(
    tx: ExtendedPrismaServiceTransaction,
    userID: number,
    maps: BufferedMapTime[]
  ) {
    const col = <K extends keyof BufferedMapTime>(k: K) =>
      maps.map((map) => map[k]);

    await tx.$executeRaw`
      WITH d AS (
        SELECT d.map, d.t
        FROM unnest(${col('mapID')}::int[], ${col('time')}::bigint[]) AS d(map, t)
        WHERE EXISTS (SELECT 1 FROM "MMap" m WHERE m.id = d.map)
      ), upserted AS (
        INSERT INTO "UserMapStats" AS s ("userID", "mapID", "timePlayed")
        SELECT ${userID}, d.map, d.t FROM d
        ON CONFLICT ("userID", "mapID") DO UPDATE SET
          "timePlayed" = s."timePlayed" + EXCLUDED."timePlayed"
      )
      UPDATE "MapStats" ms SET "timePlayed" = ms."timePlayed" + d.t
      FROM d
      WHERE ms."mapID" = d.map
    `;
  }

  /**
   * Recompute the maps' plays (players with any stats on them) and main track
   * completions from `UserTrackStats`.
   */
  async refreshMapStats(
    tx: ExtendedPrismaServiceTransaction | ExtendedPrismaService,
    mapIDs: number[]
  ): Promise<void> {
    if (mapIDs.length === 0) return;
    await tx.$executeRaw`
      UPDATE "MapStats" ms SET
        "plays" = x.plays,
        "completions" = x.completions,
        "uniqueCompletions" = x.unique
      FROM (
        SELECT
          m.map,
          COUNT(DISTINCT s."userID") FILTER (
            WHERE s."attempts" > 0 OR s."timePlayed" > 0 OR s."firstCompletionDate" IS NOT NULL
          )::int AS plays,
          COALESCE(SUM(s."completions") FILTER (WHERE s."trackType" = ${TrackType.MAIN}), 0)::int AS completions,
          COUNT(DISTINCT s."userID") FILTER (
            WHERE s."trackType" = ${TrackType.MAIN} AND s."firstCompletionDate" IS NOT NULL
          )::int AS unique
        FROM unnest(${mapIDs}::int[]) AS m(map)
        LEFT JOIN "UserTrackStats" s ON s."mapID" = m.map
        GROUP BY m.map
      ) x
      WHERE ms."mapID" = x.map
    `;
  }

  /** Put taken buffer contents back after a failed write, merging with anything buffered since. */
  private async rebuffer(userID: number, hash: Record<string, string>) {
    const args = Object.entries(hash).flat();
    try {
      await this.valkey.rebufferTrackStats(bufferKey(userID), ...args);
    } catch (error) {
      this.logger.error(
        `rebuffer: failed, buffered stats lost (userID=${userID})`,
        error
      );
    }
  }

  /**
   * Flush every buffer that's been accumulating for longer than
   * {@link FLUSH_AFTER_MS}. Runs on one worker only.
   */
  async sweep(now = Date.now()): Promise<void> {
    try {
      const stream = this.valkey.scanStream({
        match: `${BUFFER_KEY_PREFIX}*`,
        count: 1000
      });
      for await (const keys of stream as AsyncIterable<string[]>) {
        if (keys.length === 0) continue;
        const pipeline = this.valkey.pipeline();
        for (const key of keys) pipeline.hget(key, '_f');
        const results = await pipeline.exec();
        for (const [i, key] of keys.entries()) {
          const firstBuffered = Number(results[i][1]);
          if (now - firstBuffered >= FLUSH_AFTER_MS) {
            await this.flush(Number(key.slice(BUFFER_KEY_PREFIX.length)));
          }
        }
      }
    } catch (error) {
      this.logger.error('sweep: failed', error);
    }
  }

  //#endregion

  //#region Run deletion

  /**
   * Clear completions for tracks matching `where` that no longer have a
   * leaderboard run in any style, keeping attempts and time played.
   */
  async clearCompletions(
    tx: ExtendedPrismaServiceTransaction | ExtendedPrismaService,
    where: Partial<TrackKey> & { userID?: number }
  ): Promise<void> {
    const conditions = [
      Prisma.sql`s."completions" > 0 OR s."firstCompletionDate" IS NOT NULL`
    ];
    for (const column of [
      'userID',
      'mapID',
      'gamemode',
      'trackType',
      'trackNum'
    ] as const) {
      if (where[column] != null)
        conditions.push(
          Prisma.sql`s.${Prisma.raw(`"${column}"`)} = ${where[column]}`
        );
    }

    const cleared = await tx.$queryRaw<{ mapID: number }[]>`
      UPDATE "UserTrackStats" s SET
        "completions" = 0,
        "firstCompletionDate" = NULL,
        "firstCompletionAttempts" = NULL,
        "firstCompletionTimePlayed" = NULL
      WHERE (${Prisma.join(conditions, ') AND (')})
        AND NOT EXISTS (
          SELECT 1 FROM "LeaderboardRun" lr
          WHERE (lr."userID", lr."mapID", lr."gamemode", lr."trackType", lr."trackNum")
              = (s."userID", s."mapID", s."gamemode", s."trackType", s."trackNum")
        )
      RETURNING s."mapID"
    `;
    await this.refreshMapStats(tx, [
      ...new Set(cleared.map(({ mapID }) => mapID))
    ]);
  }

  /**
   * Delete stats for tracks on the map that no longer have a leaderboard in
   * any style.
   */
  async deleteRemovedTracks(
    tx: ExtendedPrismaServiceTransaction | ExtendedPrismaService,
    mapID: number
  ): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM "UserTrackStats" s
      WHERE s."mapID" = ${mapID}
        AND NOT EXISTS (
          SELECT 1 FROM "Leaderboard" l
          WHERE (l."mapID", l."gamemode", l."trackType", l."trackNum")
              = (s."mapID", s."gamemode", s."trackType", s."trackNum")
        )
    `;
    await this.refreshMapStats(tx, [mapID]);
  }

  //#endregion

  //#region Aggregates

  /** A user's own stats on a map, including anything still buffered. */
  async getUserMapPlayStats(userID: number, mapID: number) {
    await this.flush(userID);
    const [map, tracks] = await Promise.all([
      this.db.userMapStats.findUnique({
        where: { userID_mapID: { userID, mapID } }
      }),
      this.db.userTrackStats.findMany({
        where: { userID, mapID },
        orderBy: [
          { gamemode: 'asc' },
          { trackType: 'asc' },
          { trackNum: 'asc' }
        ]
      })
    ]);

    return {
      timePlayed: Number(map?.timePlayed ?? 0),
      firstPlayed: map?.firstPlayed ?? null,
      tracks: tracks.map((track) => ({
        ...track,
        timePlayed: Number(track.timePlayed),
        firstCompletionTimePlayed:
          track.firstCompletionTimePlayed == null
            ? null
            : Number(track.firstCompletionTimePlayed)
      }))
    };
  }

  /** Stats for every track on a map in a gamemode, aggregated across players. */
  getTrackStats(mapID: number, gamemode: Gamemode): Promise<TrackStats[]> {
    const key = `${mapID}:${gamemode}`;
    const now = Date.now();
    const cached = this.trackStatsCache.get(key);
    if (cached && cached.expiresAt > now) return cached.stats;

    // Drop expired entries now and then so the cache doesn't grow forever
    if (this.trackStatsCache.size > 1000) {
      for (const [k, v] of this.trackStatsCache)
        if (v.expiresAt <= now) this.trackStatsCache.delete(k);
    }

    const stats = this.queryTrackStats(mapID, gamemode);
    this.trackStatsCache.set(key, {
      expiresAt: now + TRACK_STATS_CACHE_MS,
      stats
    });
    stats.catch(() => this.trackStatsCache.delete(key));
    return stats;
  }

  private async queryTrackStats(
    mapID: number,
    gamemode: Gamemode
  ): Promise<TrackStats[]> {
    const rows = await this.db.$queryRaw<
      {
        trackType: number;
        trackNum: number;
        players: number;
        uniqueCompletions: number;
        completions: number;
        timePlayed: bigint;
        avgFirstCompletionAttempts: number | null;
        avgFirstCompletionTime: number | null;
      }[]
    >`
      SELECT
        "trackType", "trackNum",
        COUNT(*) FILTER (
          WHERE "attempts" > 0 OR "timePlayed" > 0 OR "firstCompletionDate" IS NOT NULL
        )::int AS "players",
        COUNT(*) FILTER (WHERE "firstCompletionDate" IS NOT NULL)::int AS "uniqueCompletions",
        SUM("completions")::int AS "completions",
        SUM("timePlayed")::bigint AS "timePlayed",
        AVG("firstCompletionAttempts")::float8 AS "avgFirstCompletionAttempts",
        AVG("firstCompletionTimePlayed")::float8 AS "avgFirstCompletionTime"
      FROM "UserTrackStats"
      WHERE "mapID" = ${mapID} AND "gamemode" = ${gamemode}
      GROUP BY "trackType", "trackNum"
      ORDER BY "trackType", "trackNum"
    `;

    return rows.map((row) => ({
      gamemode,
      trackType: row.trackType,
      trackNum: row.trackNum,
      players: row.players,
      uniqueCompletions: row.uniqueCompletions,
      completions: row.completions,
      timePlayed: Number(row.timePlayed),
      // Inflated on tracks played before stats were tracked, as backfilled
      // completions have no failed attempts behind them
      completionRate:
        row.players > 0 ? row.uniqueCompletions / row.players : null,
      avgFirstCompletionAttempts: row.avgFirstCompletionAttempts,
      avgFirstCompletionTime: row.avgFirstCompletionTime
    }));
  }

  //#endregion
}

//#region Valkey

const BUFFER_KEY_PREFIX = 'trackstats:';

/** Buffers older than this get flushed by the sweep. */
export const FLUSH_AFTER_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const TRACK_STATS_CACHE_MS = 60 * 1000;

export function bufferKey(userID: number): string {
  return `${BUFFER_KEY_PREFIX}${userID}`;
}

/**
 * KEYS: user's buffer key
 * ARGV: now, 1 if a map's run time follows (else 0), then the map's field
 *       prefix and time if so, then for each track: field prefix, attempts,
 *       time, completed (0/1)
 *
 * Adds to the map's run time and each track's counters, and sets each track's
 * last played. A track's first completion in the buffer records the buffer's
 * attempts and time at that point, including the completing attempt. `_f` is
 * when the buffer was first written to.
 */
const BUFFER_SCRIPT = `
local key, now = KEYS[1], ARGV[1]
redis.call('HSETNX', key, '_f', now)
local first = 3
if ARGV[2] == '1' then
  redis.call('HINCRBY', key, ARGV[3] .. 't', ARGV[4])
  first = 5
end
for i = first, #ARGV, 4 do
  local p = ARGV[i]
  local a = redis.call('HINCRBY', key, p .. 'a', ARGV[i + 1])
  local t = redis.call('HINCRBY', key, p .. 't', ARGV[i + 2])
  redis.call('HSET', key, p .. 'l', now)
  if ARGV[i + 3] == '1' then
    redis.call('HINCRBY', key, p .. 'c', 1)
    if redis.call('HSETNX', key, p .. 'fa', a) == 1 then
      redis.call('HSET', key, p .. 'ft', t, p .. 'fd', now)
    end
  end
end
`;

/**
 * KEYS: user's buffer key
 * ARGV: field/value pairs taken from the buffer by a failed flush
 *
 * Merges taken buffer contents back in as if they'd never been taken: they
 * precede anything buffered since, so a taken first completion wins, and a
 * newer one is offset by the taken attempts and time.
 */
const REBUFFER_SCRIPT = `
local key = KEYS[1]
local taken = {}
for i = 1, #ARGV, 2 do taken[ARGV[i]] = ARGV[i + 1] end
for field, value in pairs(taken) do
  local prefix = string.match(field, '^(.*:)a$')
  if prefix and taken[prefix .. 'fa'] == nil
      and redis.call('HEXISTS', key, prefix .. 'fa') == 1 then
    redis.call('HINCRBY', key, prefix .. 'fa', value)
    redis.call('HINCRBY', key, prefix .. 'ft', taken[prefix .. 't'] or 0)
  end
end
for field, value in pairs(taken) do
  local attr = string.match(field, ':(%a+)$')
  if attr == 'a' or attr == 't' or attr == 'c' then
    redis.call('HINCRBY', key, field, value)
  elseif attr == 'l' then
    if tonumber(redis.call('HGET', key, field) or 0) < tonumber(value) then
      redis.call('HSET', key, field, value)
    end
  elseif attr == 'fa' or attr == 'ft' or attr == 'fd' or field == '_f' then
    redis.call('HSET', key, field, value)
  end
end
`;

declare module 'iovalkey' {
  interface RedisCommander<Context extends ClientContext> {
    /** {@link BUFFER_SCRIPT}, registered in {@link TrackStatsService.onModuleInit}. */
    bufferTrackStats(
      key: string,
      now: number,
      ...args: (string | number)[]
    ): Result<null, Context>;

    /** {@link REBUFFER_SCRIPT}, registered in {@link TrackStatsService.onModuleInit}. */
    rebufferTrackStats(key: string, ...fields: string[]): Result<null, Context>;
  }
}

//#endregion
