import { afterEach, before, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  randomHash,
  RunTester,
  RunTesterProps,
  WebsocketTestClient
} from '@momentum/test-utils';
import {
  Gamemode,
  LeaderboardType,
  MapStatus,
  MapTestInviteState,
  Style,
  TrackType
} from '@momentum/constants';
import * as ReplayFile from '@momentum/formats/replay';
import {
  db,
  prisma,
  registerE2ETestFile,
  req,
  valkey,
  wsUrl
} from './support/e2e-environment';

// E2E tests for announce.runsubmission, sent over the game WebSocket when a
// player submits a run: to their lobby, and for WRs on a ranked main track in the
// gamemode's main style, to everyone on the map.
describe('Run announcements', () => {
  registerE2ETestFile();

  const LOBBY_A = '109775241000000011';
  const LOBBY_B = '109775241000000012';
  const OTHER_MAP_ID = 999_999;

  let map;
  let runner, runnerToken: string;
  let openClients: WebsocketTestClient[];

  before(async () => {
    map = await db.createMapWithFullLeaderboards(
      {
        name: ReplayFile.Stubs.ReplayHeaderStub.mapName,
        status: MapStatus.APPROVED
      },
      [Gamemode.AHOP, Gamemode.BHOP]
    );
    await prisma.leaderboard.create({
      data: {
        mapID: map.id,
        gamemode: Gamemode.BHOP,
        trackType: TrackType.MAIN,
        trackNum: 1,
        style: Style.W_ONLY,
        tier: 1,
        linear: true,
        type: LeaderboardType.RANKED
      }
    });
  });

  beforeEach(async () => {
    [runner, runnerToken] = await db.createAndLoginGameUser();
    openClients = [];
  });

  afterEach(async () => {
    await Promise.all(openClients.map((c) => c.close()));
    const [, keys] = await valkey.scan(
      0,
      'MATCH',
      'playerstatus:*',
      'COUNT',
      1000
    );
    if (keys.length > 0) await valkey.del(...keys);
    await db.cleanup('pastRun', 'leaderboardRun', 'user');
  });

  /** Connect a player, a new one by default, and report where they are. */
  async function connect(status?: Record<string, unknown>, token?: string) {
    token ??= (await db.createAndLoginGameUser())[1];
    const client = await WebsocketTestClient.connect(wsUrl, token);
    openClients.push(client);
    if (status) {
      const res = await client.sendAndAwait('status.update', status);
      assert.equal(res.data, null);
    }
    return client;
  }

  const inLobby = (lobbyID: string) => ({ lobbyID, isMapLobby: false });

  const onMap = (gamemode = Gamemode.AHOP) => ({ mapID: map.id, gamemode });

  const testerProps = (
    overrides: Partial<RunTesterProps> = {}
  ): RunTesterProps => ({
    token: runnerToken,
    userID: runner.id,
    gamemode: Gamemode.AHOP,
    trackType: TrackType.MAIN,
    trackNum: 1,
    style: Style.NORMAL,
    mapID: map.id,
    mapName: map.name,
    mapHash: map.currentVersion.bspHash,
    steamID: runner.steamID,
    playerName: runner.alias,
    ...overrides
  });

  async function submitRun(overrides: Partial<RunTesterProps> = {}) {
    const props = testerProps(overrides);
    const res = await RunTester.run({
      req,
      valkey,
      props,
      segments: props.trackType === TrackType.MAIN ? [1, 1] : [1]
    });
    assert.equal(res.statusCode, 200);
    return res;
  }

  /** Give a user a run, slower than RunTester's default of ~0.5s if time > 1. */
  async function createRun(
    userID: number,
    time: number,
    { gamemode = Gamemode.AHOP, style = Style.NORMAL } = {}
  ) {
    const lb = {
      mapID: map.id,
      gamemode,
      trackType: TrackType.MAIN,
      trackNum: 1,
      style
    };
    await prisma.leaderboardRun.create({
      data: {
        mmap: { connect: { id: map.id } },
        leaderboard: {
          connect: { mapID_gamemode_trackType_trackNum_style: lb }
        },
        pastRun: {
          create: {
            user: { connect: { id: userID } },
            mmap: { connect: { id: map.id } },
            gamemode: lb.gamemode,
            trackType: lb.trackType,
            trackNum: lb.trackNum,
            style: lb.style,
            time
          }
        },
        flags: [0],
        replayHash: randomHash(),
        time,
        splits: {},
        user: { connect: { id: userID } }
      }
    });
  }

  async function expectAnnouncement(client: WebsocketTestClient) {
    const msg = await client.next();
    assert.equal(msg.event, 'announce.runsubmission');
    return msg.data;
  }

  const expectNothing = (...clients: WebsocketTestClient[]) =>
    Promise.all(clients.map((c) => assert.rejects(c.next(300))));

  it('should send a run to everyone else in the lobby, wherever they are', async () => {
    const other = await db.createUser();
    await createRun(other.id, 0.001);
    const runnerClient = await connect(inLobby(LOBBY_A), runnerToken);
    const sameMap = await connect({
      ...inLobby(LOBBY_A),
      mapID: map.id,
      gamemode: Gamemode.AHOP
    });
    const otherMap = await connect({
      ...inLobby(LOBBY_A),
      mapID: OTHER_MAP_ID,
      gamemode: Gamemode.BHOP
    });
    const noMap = await connect(inLobby(LOBBY_A));
    const otherLobby = await connect(inLobby(LOBBY_B));

    const res = await submitRun();

    // Only the runner is sent splits
    const results = res.json();
    assert.ok(results[0].newPersonalBest.splits);
    delete results[0].newPersonalBest.splits;
    delete results[0].worldRecord.splits;
    assert.equal(results[0].mapName, undefined);
    results[0].mapName = map.name;
    for (const client of [sameMap, otherMap, noMap]) {
      assert.deepEqual(await expectAnnouncement(client), results);
    }
    await expectNothing(runnerClient, sameMap, otherMap, noMap, otherLobby);
  });

  it("should identify the runner on a player's first completion", async () => {
    const other = await db.createUser();
    await createRun(other.id, 0.001);
    await connect(inLobby(LOBBY_A), runnerToken);
    const member = await connect(inLobby(LOBBY_A));

    await submitRun();

    const [run] = await expectAnnouncement(member);
    assert.equal(run.isNewWorldRecord, false);
    assert.equal(run.isNewPersonalBest, true);
    assert.equal(run.lastPersonalBest, undefined);
    assert.equal(run.newPersonalBest.mapID, map.id);
    assert.equal(run.newPersonalBest.rank, 2);
    assert.equal(run.newPersonalBest.user.steamID, runner.steamID.toString());
    assert.equal(run.newPersonalBest.user.alias, runner.alias);
  });

  it('should send the WR that was beaten', async () => {
    const other = await db.createUser();
    await createRun(other.id, 100);
    const samePlace = await connect({ isMapLobby: false, ...onMap() });

    await submitRun();

    const [run] = await expectAnnouncement(samePlace);
    assert.equal(run.isNewWorldRecord, true);
    assert.equal(run.worldRecord.time, 100);
    assert.equal(run.worldRecord.userID, other.id);
  });

  it('should only send runs on a private map to players with access to it', async () => {
    const [invited, invitedToken] = await db.createAndLoginGameUser();
    await prisma.mMap.update({
      where: { id: map.id },
      data: { status: MapStatus.PRIVATE_TESTING }
    });
    await prisma.mapTestInvite.createMany({
      data: [runner, invited].map(({ id }) => ({
        mapID: map.id,
        userID: id,
        state: MapTestInviteState.ACCEPTED
      }))
    });
    await connect(inLobby(LOBBY_A), runnerToken);
    const invitedMember = await connect(inLobby(LOBBY_A), invitedToken);
    const uninvitedMember = await connect(inLobby(LOBBY_A));
    const uninvitedOnMap = await connect({ isMapLobby: false, ...onMap() });

    try {
      await submitRun();

      const [run] = await expectAnnouncement(invitedMember);
      assert.equal(run.isNewWorldRecord, true);
      assert.equal(run.mapName, map.name);
      await expectNothing(uninvitedMember, uninvitedOnMap);
    } finally {
      await prisma.mapTestInvite.deleteMany();
      await prisma.mMap.update({
        where: { id: map.id },
        data: { status: MapStatus.APPROVED }
      });
    }
  });

  it("should send runs that aren't PBs", async () => {
    await createRun(runner.id, 0.001);
    await connect(inLobby(LOBBY_A), runnerToken);
    const member = await connect(inLobby(LOBBY_A));

    await submitRun();

    const [run] = await expectAnnouncement(member);
    assert.equal(run.isNewPersonalBest, false);
    assert.equal(run.newPersonalBest, undefined);
    assert.equal(run.lastPersonalBest.time, 0.001);
    assert.equal(run.lastPersonalBest.user.steamID, runner.steamID.toString());
  });

  it('should send the results for every style a run counts for', async () => {
    const wOnly = { gamemode: Gamemode.BHOP, style: Style.W_ONLY };
    const other = await db.createUser();
    await createRun(other.id, 0.001, wOnly);
    await connect(inLobby(LOBBY_A), runnerToken);
    const member = await connect(inLobby(LOBBY_A));
    const onMapNoLobby = await connect({
      isMapLobby: false,
      ...onMap(Gamemode.BHOP)
    });

    await submitRun(wOnly);

    // Only the Normal result is a WR, which is enough to tell the map
    for (const client of [member, onMapNoLobby]) {
      const results = await expectAnnouncement(client);
      assert.deepEqual(
        results.map((r) => [r.style, r.isNewWorldRecord, r.mapName]),
        [
          [Style.W_ONLY, false, map.name],
          [Style.NORMAL, true, map.name]
        ]
      );
      assert.ok(!JSON.stringify(results).includes('splits'));
    }
    await expectNothing(member, onMapNoLobby);
  });

  it('should send a main track WR once to the lobby and everyone on the map in the same gamemode', async () => {
    const runnerClient = await connect(
      { ...inLobby(LOBBY_A), ...onMap() },
      runnerToken
    );
    const sameLobby = await connect({ ...inLobby(LOBBY_A), ...onMap() });
    const sameLobbyElsewhere = await connect({
      ...inLobby(LOBBY_A),
      mapID: OTHER_MAP_ID,
      gamemode: Gamemode.BHOP
    });
    const otherLobby = await connect({ ...inLobby(LOBBY_B), ...onMap() });
    const noLobby = await connect({ isMapLobby: false, ...onMap() });
    const otherGamemode = await connect({
      isMapLobby: false,
      ...onMap(Gamemode.BHOP)
    });
    const otherMap = await connect({
      isMapLobby: false,
      mapID: OTHER_MAP_ID,
      gamemode: Gamemode.AHOP
    });

    await submitRun();

    for (const client of [sameLobby, sameLobbyElsewhere, otherLobby, noLobby]) {
      const [run] = await expectAnnouncement(client);
      assert.equal(run.isNewWorldRecord, true);
    }
    await expectNothing(
      runnerClient,
      sameLobby,
      sameLobbyElsewhere,
      otherLobby,
      noLobby,
      otherGamemode,
      otherMap
    );
  });

  it('should send a WR to the map if the runner is not in a lobby', async () => {
    await connect({ isMapLobby: false, ...onMap() }, runnerToken);
    const samePlace = await connect({ isMapLobby: false, ...onMap() });
    const elsewhere = await connect(inLobby(LOBBY_A));

    await submitRun();

    const [run] = await expectAnnouncement(samePlace);
    assert.equal(run.isNewWorldRecord, true);
    await expectNothing(elsewhere);
  });

  it("should not send PBs that aren't WRs to the map", async () => {
    const other = await db.createUser();
    await createRun(other.id, 0.001);
    await connect({ isMapLobby: false, ...onMap() }, runnerToken);
    const samePlace = await connect({ isMapLobby: false, ...onMap() });

    const res = await submitRun();

    assert.equal(res.json()[0].isNewPersonalBest, true);
    await expectNothing(samePlace);
  });

  it('should only send WRs on other tracks to the lobby', async () => {
    await connect({ ...inLobby(LOBBY_A), ...onMap() }, runnerToken);
    const member = await connect(inLobby(LOBBY_A));
    const samePlace = await connect({ isMapLobby: false, ...onMap() });

    await submitRun({ trackType: TrackType.STAGE });

    const [run] = await expectAnnouncement(member);
    assert.equal(run.isNewWorldRecord, true);
    await expectNothing(samePlace);
  });

  it('should only send WRs in other styles to the lobby', async () => {
    const gamemode = Gamemode.BHOP;
    const other = await db.createUser();
    await createRun(other.id, 0.001, { gamemode });
    await connect({ ...inLobby(LOBBY_A), ...onMap(gamemode) }, runnerToken);
    const member = await connect(inLobby(LOBBY_A));
    const samePlace = await connect({ isMapLobby: false, ...onMap(gamemode) });

    await submitRun({ gamemode, style: Style.W_ONLY });

    const results = await expectAnnouncement(member);
    assert.deepEqual(
      results.map((r) => [r.style, r.isNewWorldRecord]),
      [
        [Style.W_ONLY, true],
        [Style.NORMAL, false]
      ]
    );
    await expectNothing(samePlace);
  });

  it('should only send WRs on unranked leaderboards to the lobby', async () => {
    const where = {
      mapID: map.id,
      gamemode: Gamemode.AHOP,
      trackType: TrackType.MAIN
    };
    await prisma.leaderboard.updateMany({
      where,
      data: { type: LeaderboardType.UNRANKED }
    });
    await connect({ ...inLobby(LOBBY_A), ...onMap() }, runnerToken);
    const member = await connect(inLobby(LOBBY_A));
    const samePlace = await connect({ isMapLobby: false, ...onMap() });

    try {
      await submitRun();

      const [run] = await expectAnnouncement(member);
      assert.equal(run.isNewWorldRecord, true);
      await expectNothing(samePlace);
    } finally {
      await prisma.leaderboard.updateMany({
        where,
        data: { type: LeaderboardType.RANKED }
      });
    }
  });
});
