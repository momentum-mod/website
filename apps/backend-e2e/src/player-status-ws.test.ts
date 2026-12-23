import { afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  arrayContaining,
  matchesExact,
  WebsocketTestClient
} from '@momentum/test-utils';
import * as assert from 'node:assert/strict';
import { Gamemode } from '@momentum/constants';
import {
  app,
  valkey,
  db,
  wsUrl,
  registerE2ETestFile
} from './support/e2e-environment';
import { PlayerStatusService } from '../../backend/src/app/modules/player-status/player-status.service';
import { WebsocketService } from '../../backend/src/app/modules/websockets/websocket.service';
import { AuthenticatedWebSocket } from '../../backend/src/app/modules/websockets/websocket.adapter';
import { WsResponseDto } from '../../backend/src/app/dto';

// E2E tests for the player status half of the game connection WebSocket gateway
// (status.update/clear, lobby.mapcounts), and the PlayerStatusService queries
// built on the state it records.
describe('Game Connection Gateway - player statuses', () => {
  registerE2ETestFile();
  let playerStatusService: PlayerStatusService;

  let user, token: string, openClients: WebsocketTestClient[];

  const LOBBY_A = '109775241000000001';
  const LOBBY_B = '109775241000000002';

  before(() => {
    playerStatusService = app.get(PlayerStatusService);
  });

  beforeEach(async () => {
    [user, token] = await db.createAndLoginGameUser();
    openClients = [];
  });

  afterEach(async () => {
    await Promise.all(openClients.map((c) => c.close()));
    await clearStatuses();
    await db.cleanup('user');
  });

  const connect = async (t = token) => {
    const client = await WebsocketTestClient.connect(wsUrl, t);
    openClients.push(client);
    return client;
  };

  async function clearStatuses() {
    const [, keys] = await valkey.scan(
      0,
      'MATCH',
      'playerstatus:*',
      'COUNT',
      1000
    );
    if (keys.length > 0) await valkey.del(...keys);
    playerStatusService['mapCountsCache'].clear();
  }

  // Disconnect cleanup runs from the socket's close event, which nothing
  // awaits, so poll for its effects.
  async function waitFor(check: () => Promise<boolean>, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error('Timed out waiting');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  describe('status.update', () => {
    it('should record the lobby the player is in', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(res, { event: 'status.update', data: null });
      assert.deepEqual(await playerStatusService.getStatus(user.id), {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP,
        spectatingSteamID: undefined
      });
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), [
        user.id
      ]);
    });

    it('should record a custom lobby with no map', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      assert.equal(res.data, null);
      assert.ok(
        matchesExact(await playerStatusService.getStatus(user.id), {
          lobbyID: LOBBY_A,
          isMapLobby: false,
          mapID: undefined,
          gamemode: undefined,
          spectatingSteamID: undefined
        })
      );
    });

    it('should record the map of a player not in a lobby', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        isMapLobby: false,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.equal(res.data, null);
      assert.deepEqual(await playerStatusService.getStatus(user.id), {
        lobbyID: undefined,
        isMapLobby: false,
        mapID: 10,
        gamemode: Gamemode.AHOP,
        spectatingSteamID: undefined
      });
      assert.deepEqual(
        await playerStatusService.getMapPlayers(Gamemode.AHOP, 10),
        [user.id]
      );
      assert.deepEqual(
        (await playerStatusService.getMapPlayerCounts(Gamemode.AHOP)).counts,
        []
      );
    });

    it('should return an error for a map lobby with no lobby ID', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.ok(res.data?.error);
      assert.equal(await playerStatusService.getStatus(user.id), null);
    });

    it('should return an error for a status with no lobby or map', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        isMapLobby: false
      });

      assert.ok(res.data?.error);
      assert.equal(await playerStatusService.getStatus(user.id), null);
    });

    it('should record who the player is spectating', async () => {
      const client = await connect();

      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP,
        spectatingSteamID: '76561198000000001'
      });

      assert.equal(
        (await playerStatusService.getStatus(user.id)).spectatingSteamID,
        '76561198000000001'
      );
      assert.deepEqual(
        await playerStatusService.getLobbyMemberStatuses(LOBBY_A),
        [
          {
            userID: user.id,
            status: {
              lobbyID: LOBBY_A,
              isMapLobby: true,
              mapID: 10,
              gamemode: Gamemode.AHOP,
              spectatingSteamID: '76561198000000001'
            }
          }
        ]
      );

      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.equal(
        (await playerStatusService.getStatus(user.id)).spectatingSteamID,
        undefined
      );
    });

    it('should move the player off their previous map', async () => {
      const client = await connect();

      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false,
        mapID: 11,
        gamemode: Gamemode.BHOP
      });

      assert.deepEqual(
        await playerStatusService.getMapPlayers(Gamemode.AHOP, 10),
        []
      );
      assert.deepEqual(
        await playerStatusService.getMapPlayers(Gamemode.BHOP, 11),
        [user.id]
      );

      await client.sendAndAwait('status.clear');

      assert.deepEqual(
        await playerStatusService.getMapPlayers(Gamemode.BHOP, 11),
        []
      );
    });

    it('should move the player out of their previous lobby', async () => {
      const client = await connect();

      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_B,
        isMapLobby: true,
        mapID: 11,
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), []);
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_B), [
        user.id
      ]);
      assert.deepEqual(
        (await playerStatusService.getMapPlayerCounts(Gamemode.AHOP)).counts,
        [{ mapID: 11, count: 1 }]
      );
    });

    it('should return an error for a map lobby with no map', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true
      });

      assert.notEqual(res.data.error, undefined);
      assert.equal(await playerStatusService.getStatus(user.id), null);
    });

    it('should prune expired members from the sets it writes to', async () => {
      const client = await connect();
      await valkey.zadd(`playerstatus:members:${LOBBY_A}`, Date.now() - 1, 999);
      await valkey.zadd(
        `playerstatus:map:${Gamemode.AHOP}:10`,
        Date.now() - 1,
        999
      );
      await valkey.zadd(
        `playerstatus:maps:${Gamemode.AHOP}`,
        Date.now() - 1,
        12
      );

      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(
        await valkey.zrange(`playerstatus:members:${LOBBY_A}`, 0, '-1'),
        [user.id.toString()]
      );
      assert.deepEqual(
        await valkey.zrange(`playerstatus:map:${Gamemode.AHOP}:10`, 0, '-1'),
        [user.id.toString()]
      );
      assert.deepEqual(
        await valkey.zrange(`playerstatus:maps:${Gamemode.AHOP}`, 0, '-1'),
        ['10']
      );
    });

    it('should return an error for a malformed lobby ID', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('status.update', {
        lobbyID: 'not a steam id',
        isMapLobby: false
      });

      assert.notEqual(res.data.error, undefined);
      assert.equal(await playerStatusService.getStatus(user.id), null);
    });
  });

  describe('status.clear', () => {
    it('should clear the player from their lobby', async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      const res = await client.sendAndAwait('status.clear');

      assert.deepEqual(res, { event: 'status.clear', data: null });
      assert.equal(await playerStatusService.getStatus(user.id), null);
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), []);
      assert.deepEqual(
        (await playerStatusService.getMapPlayerCounts(Gamemode.AHOP)).counts,
        []
      );
    });
  });

  describe('lobby.update and lobby.leave', () => {
    it('should still update and clear the status', async () => {
      const client = await connect();

      const updateRes = await client.sendAndAwait('lobby.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(updateRes, { event: 'lobby.update', data: null });
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), [
        user.id
      ]);

      const leaveRes = await client.sendAndAwait('lobby.leave');

      assert.deepEqual(leaveRes, { event: 'lobby.leave', data: null });
      assert.equal(await playerStatusService.getStatus(user.id), null);
    });
  });

  describe('disconnect', () => {
    it("should clear the player's lobby when their connection closes", async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      await client.close();

      await waitFor(
        async () => (await playerStatusService.getStatus(user.id)) === null
      );
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), []);
    });

    it('should leave the lobby alone if another connection has taken it over', async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      // As if the user reconnected on another worker, whose update landed
      // before this socket's close.
      await valkey.hset(
        `playerstatus:user:${user.id}`,
        'connectionID',
        'other'
      );

      await client.close();
      // Give the close handler a chance to (wrongly) run.
      await new Promise((resolve) => setTimeout(resolve, 200));

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_A
        }
      );
    });
  });

  // A replaced connection stays open until its worker hears about the
  // replacement, so it can still send messages that must not clobber the new
  // connection's lobby. The replacement announcement can't be delayed here, so
  // stand in for the replaced connection with one that's just older.
  describe('replaced connections', () => {
    let staleClient: AuthenticatedWebSocket;

    beforeEach(async () => {
      await connect();
      const { connectedAt } = app.get(WebsocketService).getClient(user.id);
      staleClient = {
        userID: user.id,
        connectionID: 'stale',
        connectedAt: connectedAt - 1000
      } as AuthenticatedWebSocket;
    });

    it("should not overwrite the newer connection's lobby", async () => {
      const client = openClients[0];
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      await playerStatusService.updateStatus(staleClient, {
        lobbyID: LOBBY_B,
        isMapLobby: false
      });

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_A
        }
      );
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_B), []);
    });

    it("should not clear the newer connection's lobby", async () => {
      const client = openClients[0];
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      await playerStatusService.clearStatus(staleClient);
      await playerStatusService.handleDisconnect(staleClient);

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_A
        }
      );
    });

    it('should not take over after the newer connection left its lobby', async () => {
      const client = openClients[0];
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });
      await client.sendAndAwait('status.clear');

      await playerStatusService.updateStatus(staleClient, {
        lobbyID: LOBBY_B,
        isMapLobby: false
      });

      assert.equal(await playerStatusService.getStatus(user.id), null);
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_B), []);
      assert.equal(playerStatusService['localStatuses'].has(user.id), false);
    });

    it("should be replaced by a newer connection's lobby", async () => {
      await playerStatusService.updateStatus(staleClient, {
        lobbyID: LOBBY_B,
        isMapLobby: false
      });

      await openClients[0].sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_A
        }
      );
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_B), []);
    });
  });

  describe('lobby.mapcounts', () => {
    it("should count the players in each map's lobbies", async () => {
      const [, token2] = await db.createAndLoginGameUser();
      const [, token3] = await db.createAndLoginGameUser();
      const [, token4] = await db.createAndLoginGameUser();

      const statuses = [
        [
          token,
          {
            lobbyID: LOBBY_A,
            mapID: 10,
            gamemode: Gamemode.AHOP
          }
        ],
        [
          token2,
          {
            lobbyID: LOBBY_A,
            mapID: 10,
            gamemode: Gamemode.AHOP
          }
        ],
        [
          token3,
          {
            lobbyID: LOBBY_B,
            mapID: 11,
            gamemode: Gamemode.AHOP
          }
        ],
        [
          token4,
          {
            lobbyID: LOBBY_B,
            mapID: 10,
            gamemode: Gamemode.BHOP
          }
        ]
      ] as const;
      for (const [t, status] of statuses) {
        const client = await connect(t);
        await client.sendAndAwait('status.update', {
          ...status,
          isMapLobby: true
        });
      }

      const res = await openClients[0].sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });

      assert.equal(res.event, 'lobby.mapcounts');
      assert.equal(res.data.gamemode, Gamemode.AHOP);
      assert.equal(res.data.counts.length, 2);
      assert.ok(
        matchesExact(
          res.data.counts,
          arrayContaining([
            { mapID: 10, count: 2 },
            { mapID: 11, count: 1 }
          ])
        )
      );
    });

    it('should not count players in custom lobbies', async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      const res = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(res.data.counts, []);
    });

    it('should not count expired entries', async () => {
      const client = await connect();
      await valkey.zadd(
        `playerstatus:maps:${Gamemode.AHOP}`,
        Date.now() + 60_000,
        12
      );
      await valkey.zadd(
        `playerstatus:map:${Gamemode.AHOP}:12`,
        Date.now() - 1,
        999
      );

      const res = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });

      assert.deepEqual(res.data.counts, []);
    });

    it('should serve cached counts until the cache expires', async () => {
      const client = await connect();
      const status = {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      };
      await client.sendAndAwait('status.update', status);

      const first = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });
      assert.deepEqual(first.data.counts, [{ mapID: 10, count: 1 }]);

      const [, token2] = await db.createAndLoginGameUser();
      const client2 = await connect(token2);
      await client2.sendAndAwait('status.update', status);

      const cached = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });
      assert.deepEqual(cached.data.counts, [{ mapID: 10, count: 1 }]);

      playerStatusService['mapCountsCache'].clear();
      const fresh = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });
      assert.deepEqual(fresh.data.counts, [{ mapID: 10, count: 2 }]);
    });

    it('should return an error for an invalid gamemode', async () => {
      const client = await connect();

      const res = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: 'surf'
      });

      assert.notEqual(res.data.error, undefined);
    });
  });

  describe('refresh', () => {
    it("should push back the expiry of this worker's statuses", async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });
      const membersKey = `playerstatus:members:${LOBBY_A}`;
      const before = Number(await valkey.zscore(membersKey, user.id));
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Each tick refreshes one slice of users, so run a full cycle.
      for (let i = 0; i < 12; i++) {
        await playerStatusService['refreshLocalStatuses']();
      }

      assert.ok(Number(await valkey.zscore(membersKey, user.id)) > before);
      assert.ok((await valkey.ttl(`playerstatus:user:${user.id}`)) > 0);
    });

    it('should restore statuses Valkey has lost', async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: true,
        mapID: 10,
        gamemode: Gamemode.AHOP
      });

      // As if Valkey restarted without persistence
      await clearStatuses();

      for (let i = 0; i < 12; i++) {
        await playerStatusService['refreshLocalStatuses']();
      }

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_A,
          mapID: 10
        }
      );
      assert.deepEqual(await playerStatusService.getLobbyMembers(LOBBY_A), [
        user.id
      ]);
      const res = await client.sendAndAwait('lobby.mapcounts', {
        gamemode: Gamemode.AHOP
      });
      assert.deepEqual(res.data.counts, [{ mapID: 10, count: 1 }]);
    });

    it('should forget statuses another connection has taken over', async () => {
      const client = await connect();
      await client.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });

      // As if the user reconnected on another worker and reported a new lobby
      await valkey.hset(
        `playerstatus:user:${user.id}`,
        'connectionID',
        'other',
        'lobbyID',
        LOBBY_B
      );

      for (let i = 0; i < 12; i++) {
        await playerStatusService['refreshLocalStatuses']();
      }

      assert.partialDeepStrictEqual(
        await playerStatusService.getStatus(user.id),
        {
          lobbyID: LOBBY_B
        }
      );
      assert.equal(playerStatusService['localStatuses'].has(user.id), false);
    });
  });

  describe('broadcastToLobby', () => {
    it('should message everyone else in the lobby', async () => {
      const [, token2] = await db.createAndLoginGameUser();
      const [, token3] = await db.createAndLoginGameUser();

      const sender = await connect();
      const member = await connect(token2);
      const outsider = await connect(token3);

      await sender.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });
      await member.sendAndAwait('status.update', {
        lobbyID: LOBBY_A,
        isMapLobby: false
      });
      await outsider.sendAndAwait('status.update', {
        lobbyID: LOBBY_B,
        isMapLobby: false
      });

      class MockDto {
        hello: string;
        constructor(hello: string) {
          this.hello = hello;
        }
      }

      const message = new WsResponseDto(MockDto, 'lobby.test', {
        hello: 'world'
      });
      await playerStatusService.broadcastToLobby(LOBBY_A, message, {
        excludeUserID: user.id
      });

      assert.deepEqual(await member.next(), {
        event: 'lobby.test',
        data: { hello: 'world' }
      });
      await assert.rejects(sender.next(200));
      await assert.rejects(outsider.next(200));
    });
  });
});
