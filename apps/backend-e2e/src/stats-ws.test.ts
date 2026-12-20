import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  matchesPartial,
  RunTester,
  WebsocketTestClient
} from '@momentum/test-utils';
import { Gamemode, MapStatus, Style, TrackType } from '@momentum/constants';
import { sleep } from '@momentum/util-fn';
import * as ReplayFile from '@momentum/formats/replay';
import {
  prisma,
  valkey,
  req,
  db,
  wsUrl,
  registerE2ETestFile
} from './support/e2e-environment';

// Play stats counted from the run session lifecycle (game WebSocket + HTTP
// replay upload): attempts and run time on tracks and maps.
describe('Game Connection Gateway - play stats', () => {
  registerE2ETestFile();
  let map, otherMap;

  let user, token: string, openClients: WebsocketTestClient[];

  before(async () => {
    // Main track with two stages, plus a bonus
    map = await db.createMapWithFullLeaderboards(
      {
        name: ReplayFile.Stubs.ReplayHeaderStub.mapName,
        status: MapStatus.APPROVED
      },
      [Gamemode.AHOP, Gamemode.BHOP]
    );
    otherMap = await db.createMapWithFullLeaderboards({
      status: MapStatus.APPROVED
    });
  });

  after(async () => {
    await db.cleanup('mMap');
  });

  beforeEach(async () => {
    [user, token] = await db.createAndLoginGameUser();
    openClients = [];
  });

  afterEach(async () => {
    await Promise.all(openClients.map((c) => c.close()));
    await clearValkey();
    await db.cleanup('pastRun', 'leaderboardRun', 'user');
    await prisma.mapStats.updateMany({
      where: { mapID: { in: [map.id, otherMap.id] } },
      data: { completions: 0, uniqueCompletions: 0, plays: 0, timePlayed: 0 }
    });
  });

  const connect = async (t = token) => {
    const client = await WebsocketTestClient.connect(wsUrl, t);
    openClients.push(client);
    return client;
  };

  async function clearValkey() {
    for (const pattern of ['runsess*', 'trackstats*']) {
      const [, keys] = await valkey.scan(0, 'MATCH', pattern, 'COUNT', 1000);
      if (keys.length > 0) await valkey.del(...keys);
    }
  }

  /** Make a session look like it started `ms` ago */
  async function ageSession(sessionID: number, ms: number) {
    const then = Date.now() - ms;
    await valkey.hset(`runsess:dat:${sessionID}`, 'createdAt', then);

    // Map time runs from when the user's earliest open session started
    const mapKey = `runsess:map:${user.id}`;
    const since = Number(await valkey.hget(mapKey, 'since'));
    if (since && then < since) await valkey.hset(mapKey, 'since', then);
  }

  async function createSession(
    client: WebsocketTestClient,
    trackType = TrackType.MAIN,
    trackNum = 1
  ): Promise<number> {
    const res = await client.sendAndAwait('runsession.create', {
      mapID: map.id,
      gamemode: Gamemode.AHOP,
      trackType,
      trackNum
    });
    assert.equal(res.data.error, undefined);
    return res.data.id;
  }

  const getTrackStats = (trackType = TrackType.MAIN, trackNum = 1) =>
    prisma.userTrackStats.findUnique({
      where: {
        userID_mapID_gamemode_trackType_trackNum: {
          userID: user.id,
          mapID: map.id,
          gamemode: Gamemode.AHOP,
          trackType,
          trackNum
        }
      }
    });

  const getUserMapStats = (mapID = map.id) =>
    prisma.userMapStats.findUnique({
      where: { userID_mapID: { userID: user.id, mapID } }
    });

  /**
   * Flush the user's buffered stats by closing their connection, which also
   * counts any runs it left open. Waits for the write by watching the user's
   * map time, which each flush here creates or changes.
   */
  async function flush(client: WebsocketTestClient) {
    const before = await getUserMapStats();
    await client.close();
    const after = await waitFor(async () => {
      const stats = await getUserMapStats();
      return stats && (!before || stats.timePlayed !== before.timePlayed)
        ? stats
        : null;
    });
    assert.ok(after);
  }

  async function waitFor<T>(fn: () => Promise<T>, timeoutMs = 5000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const result = await fn();
      if (result || Date.now() > until) return result;
      await sleep(50);
    }
  }

  describe('run attempts', () => {
    it('should count a restart after a long enough run as an attempt', async () => {
      const client = await connect();
      const first = await createSession(client);
      await ageSession(first, 10_000);
      await createSession(client);
      await flush(client);

      const stats = await getTrackStats();
      assert.equal(stats.attempts, 1);
      assert.ok(Number(stats.timePlayed) >= 10_000);
      assert.ok(Number(stats.timePlayed) < 15_000);
      assert.equal(stats.completions, 0);
      assert.equal(stats.firstCompletionDate, null);
    });

    it('should count the time but not an attempt for a quick restart', async () => {
      const client = await connect();
      await createSession(client);
      await createSession(client);
      await flush(client);

      const stats = await getTrackStats();
      assert.equal(stats.attempts, 0);
      assert.ok(Number(stats.timePlayed) < 3000);
    });

    it('should count an invalidated run as an attempt', async () => {
      const client = await connect();
      const sessionID = await createSession(client, TrackType.BONUS, 1);
      await ageSession(sessionID, 5000);
      const res = await client.sendAndAwait('runsession.invalidate', {
        sessionID
      });
      assert.equal(res.data, null);
      await flush(client);

      assert.ok(
        matchesPartial(await getTrackStats(TrackType.BONUS, 1), { attempts: 1 })
      );
    });

    it('should only count a run once however it is stopped', async () => {
      const client = await connect();
      const sessionID = await createSession(client, TrackType.BONUS, 1);
      await ageSession(sessionID, 5000);
      await client.sendAndAwait('runsession.end', { sessionID });
      // Neither of these should count it again
      await createSession(client, TrackType.BONUS, 1);
      await flush(client);

      assert.ok(
        matchesPartial(await getTrackStats(TrackType.BONUS, 1), { attempts: 1 })
      );
    });

    it('should count runs left open when the connection closes', async () => {
      const client = await connect();
      const sessionID = await createSession(client);
      await ageSession(sessionID, 5000);
      await client.close();

      const stats = await waitFor(() => getTrackStats());
      assert.equal(stats.attempts, 1);
      assert.ok(Number(stats.timePlayed) >= 5000);

      // The session itself is kept in case the client reconnects to finish it
      assert.equal(await valkey.exists(`runsess:dat:${sessionID}`), 1);
    });

    // The game runs its own stage sessions alongside a main track run
    it("should not credit stages from a main track run's progress", async () => {
      const client = await connect();
      const sessionID = await createSession(client);
      await ageSession(sessionID, 8000);

      const res = await client.sendAndAwait('runsession.update', {
        sessionID,
        majorNum: 2,
        minorNum: 1,
        time: 8
      });
      assert.equal(res.data, null);

      await client.sendAndAwait('runsession.invalidate', { sessionID });
      await flush(client);

      assert.equal(await getTrackStats(TrackType.STAGE, 1), null);
      assert.ok(
        matchesPartial(await getTrackStats(), { attempts: 1, completions: 0 })
      );
    });
  });

  describe('completions', () => {
    const newTester = () =>
      new RunTester(req, valkey, {
        token,
        userID: user.id,
        gamemode: Gamemode.AHOP,
        trackType: TrackType.MAIN,
        trackNum: 1,
        style: Style.NORMAL,
        mapID: map.id,
        mapName: map.name,
        mapHash: map.currentVersion.bspHash,
        steamID: user.steamID,
        playerName: 'Abstract Barry'
      });

    it('should record the first completion when runsession.end comes first', async () => {
      const client = await connect();

      // A failed attempt beforehand
      const failed = await createSession(client);
      await ageSession(failed, 5000);
      await client.sendAndAwait('runsession.invalidate', {
        sessionID: failed
      });

      const tester = newTester();
      await tester.startRun();
      await tester.doSegment([1, 1]);
      await client.sendAndAwait('runsession.end', {
        sessionID: tester.sessionID
      });
      const res = await tester.endRun();
      assert.equal(res.statusCode, 200);

      // Completions flush straight away
      const stats = await getTrackStats();
      assert.ok(
        matchesPartial(stats, {
          attempts: 2,
          completions: 1,
          firstCompletionAttempts: 2
        })
      );
      assert.notEqual(stats.firstCompletionDate, null);
      assert.ok(Number(stats.firstCompletionTimePlayed) >= 5000);
    });

    it('should record the first completion when the upload comes first', async () => {
      const tester = newTester();
      await tester.startRun();
      await tester.doSegment([1, 1]);
      const res = await tester.endRun();
      assert.equal(res.statusCode, 200);

      const client = await connect();
      const endRes = await client.sendAndAwait('runsession.end', {
        sessionID: tester.sessionID
      });
      assert.equal(endRes.data, null);

      // The upload counted the attempt and flushed, runsession.end adds nothing
      assert.equal(await valkey.exists(`trackstats:${user.id}`), 0);
      assert.ok(
        matchesPartial(await getTrackStats(), {
          attempts: 1,
          completions: 1,
          firstCompletionAttempts: 1
        })
      );
    });

    it('should keep the first completion stats on later completions', async () => {
      for (let i = 0; i < 2; i++) {
        const tester = newTester();
        await tester.startRun();
        await tester.doSegment([1, 1]);
        const res = await tester.endRun();
        assert.equal(res.statusCode, 200);
      }

      assert.ok(
        matchesPartial(await getTrackStats(), {
          attempts: 2,
          completions: 2,
          firstCompletionAttempts: 1
        })
      );
    });
  });

  describe('map time', () => {
    it("should add a run's time to the map", async () => {
      const client = await connect();
      const sessionID = await createSession(client);
      await ageSession(sessionID, 8000);
      await client.sendAndAwait('runsession.invalidate', { sessionID });
      await flush(client);

      const mapStats = await getUserMapStats();
      assert.ok(Number(mapStats.timePlayed) >= 8000);
      assert.ok(Number(mapStats.timePlayed) < 12_000);
      assert.ok(
        (await getTrackStats()).lastPlayed.getTime() > Date.now() - 60_000
      );

      const totals = await prisma.mapStats.findUnique({
        where: { mapID: map.id }
      });
      assert.equal(totals.plays, 1);
      assert.equal(Number(totals.timePlayed), Number(mapStats.timePlayed));
    });

    it('should count overlapping runs once', async () => {
      const client = await connect();
      const main = await createSession(client);
      const stage = await createSession(client, TrackType.STAGE, 1);
      await ageSession(main, 10_000);
      await ageSession(stage, 5000);

      await client.sendAndAwait('runsession.invalidate', { sessionID: stage });
      await client.sendAndAwait('runsession.invalidate', { sessionID: main });
      await flush(client);

      const time = Number((await getUserMapStats()).timePlayed);
      assert.ok(time >= 10_000);
      assert.ok(time < 13_000);
      assert.ok(
        matchesPartial(await getTrackStats(TrackType.STAGE, 1), { attempts: 1 })
      );
    });

    it('should only count a player once in plays', async () => {
      for (let i = 0; i < 2; i++) {
        const client = await connect();
        const sessionID = await createSession(client);
        await ageSession(sessionID, 1000);
        await flush(client);
      }

      assert.ok(Number((await getUserMapStats()).timePlayed) >= 2000);
      const totals = await prisma.mapStats.findUnique({
        where: { mapID: map.id }
      });
      assert.equal(totals.plays, 1);
    });

    it('should close runs left open on another map when starting one', async () => {
      const client = await connect();
      const sessionID = await createSession(client);
      await ageSession(sessionID, 5000);

      const res = await client.sendAndAwait('runsession.create', {
        mapID: otherMap.id,
        gamemode: Gamemode.AHOP,
        trackType: TrackType.MAIN,
        trackNum: 1
      });
      assert.equal(res.data.error, undefined);

      // Abandoned, so it's gone
      assert.equal(await valkey.exists(`runsess:dat:${sessionID}`), 0);
      const ids = await valkey.lrange(`runsess:id:${user.id}`, 0, -1);
      assert.deepEqual(ids, [res.data.id.toString()]);

      await flush(client);

      assert.ok(matchesPartial(await getTrackStats(), { attempts: 1 }));
      const mapStats = await getUserMapStats();
      assert.ok(Number(mapStats.timePlayed) >= 5000);
      assert.ok(Number(mapStats.timePlayed) < 8000);
    });
  });
});
