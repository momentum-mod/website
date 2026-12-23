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
  MapStatus,
  RunAnnouncementReason,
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

// E2E tests for run.announce: who gets told about a submitted run, over the
// game WebSocket.
describe('Run announcements', () => {
  registerE2ETestFile();

  const LOBBY = '109775241000000011';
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

  /** Connect a new player and report where they are. */
  async function player(status: Record<string, unknown>) {
    const [user, token] = await db.createAndLoginGameUser();
    const client = await WebsocketTestClient.connect(wsUrl, token);
    openClients.push(client);
    const res = await client.sendAndAwait('status.update', status);
    assert.equal(res.data, null);
    return { user, client };
  }

  const onMap = (gamemode = Gamemode.AHOP) => ({
    isMapLobby: false,
    mapID: map.id,
    gamemode
  });

  const inLobby = (mapID: number, gamemode = Gamemode.AHOP) => ({
    lobbyID: LOBBY,
    isMapLobby: false,
    mapID,
    gamemode
  });

  /**
   * The runner, in LOBBY on the map, plus:
   *  - mapPlayer: on the map, in no lobby
   *  - lobbyMate: in LOBBY on another map
   *  - spectator: in LOBBY on the map, spectating the runner
   *  - otherMode: in LOBBY on the map in another gamemode
   */
  async function setUpPlayers() {
    const runnerClient = await WebsocketTestClient.connect(wsUrl, runnerToken);
    openClients.push(runnerClient);
    await runnerClient.sendAndAwait('status.update', inLobby(map.id));

    return {
      runnerClient,
      mapPlayer: await player(onMap()),
      lobbyMate: await player(inLobby(OTHER_MAP_ID)),
      spectator: await player({
        ...inLobby(map.id),
        spectatingSteamID: runner.steamID.toString()
      }),
      otherMode: await player(inLobby(map.id, Gamemode.BHOP))
    };
  }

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
    trackType = TrackType.MAIN
  ) {
    const lb = {
      mapID: map.id,
      gamemode: Gamemode.AHOP,
      trackType,
      trackNum: 1,
      style: Style.NORMAL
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
    assert.equal(msg.event, 'run.announce');
    return msg.data;
  }

  const expectNothing = (...clients: WebsocketTestClient[]) =>
    Promise.all(clients.map((c) => assert.rejects(c.next(300))));

  it('should announce a main WR to the map, the lobby and spectators', async () => {
    const other = await db.createUser();
    await createRun(other.id, 10);
    const players = await setUpPlayers();

    await submitRun();

    const mapPlayerMsg = await expectAnnouncement(players.mapPlayer.client);
    assert.equal(mapPlayerMsg.reasons, RunAnnouncementReason.MAP);
    assert.equal(mapPlayerMsg.isWR, true);
    assert.equal(mapPlayerMsg.isPB, true);
    assert.equal(mapPlayerMsg.userID, runner.id);
    assert.equal(mapPlayerMsg.steamID, runner.steamID.toString());
    assert.equal(mapPlayerMsg.alias, runner.alias);
    assert.equal(mapPlayerMsg.mapID, map.id);
    assert.equal(mapPlayerMsg.mapName, map.name);
    assert.equal(mapPlayerMsg.gamemode, Gamemode.AHOP);
    assert.equal(mapPlayerMsg.trackType, TrackType.MAIN);
    assert.equal(mapPlayerMsg.style, Style.NORMAL);
    assert.equal(mapPlayerMsg.rank, 1);
    assert.equal(mapPlayerMsg.totalRuns, 2);
    assert.equal(mapPlayerMsg.previousTime, 10);

    assert.equal(
      (await expectAnnouncement(players.lobbyMate.client)).reasons,
      RunAnnouncementReason.LOBBY
    );
    assert.equal(
      (await expectAnnouncement(players.spectator.client)).reasons,
      RunAnnouncementReason.MAP |
        RunAnnouncementReason.LOBBY |
        RunAnnouncementReason.SPECTATING
    );
    assert.equal(
      (await expectAnnouncement(players.otherMode.client)).reasons,
      RunAnnouncementReason.LOBBY
    );

    // Nobody hears twice, and the runner hears nothing
    await expectNothing(
      players.mapPlayer.client,
      players.lobbyMate.client,
      players.spectator.client,
      players.otherMode.client,
      players.runnerClient
    );
  });

  it('should announce a main PB to the lobby only', async () => {
    const other = await db.createUser();
    await createRun(other.id, 0.001);
    await createRun(runner.id, 10);
    const players = await setUpPlayers();

    await submitRun();

    const msg = await expectAnnouncement(players.lobbyMate.client);
    assert.equal(msg.reasons, RunAnnouncementReason.LOBBY);
    assert.equal(msg.isWR, false);
    assert.equal(msg.isPB, true);
    assert.equal(msg.rank, 2);
    assert.equal(msg.previousTime, 10);
    await expectAnnouncement(players.spectator.client);
    await expectAnnouncement(players.otherMode.client);

    await expectNothing(
      players.mapPlayer.client,
      players.lobbyMate.client,
      players.spectator.client,
      players.otherMode.client
    );
  });

  it('should only tell spectators about a run that isn’t a PB', async () => {
    await createRun(runner.id, 0.001);
    const players = await setUpPlayers();

    await submitRun();

    const msg = await expectAnnouncement(players.spectator.client);
    assert.equal(msg.reasons, RunAnnouncementReason.SPECTATING);
    assert.equal(msg.isPB, false);
    assert.equal(msg.rank, undefined);
    assert.equal(msg.previousTime, 0.001);

    await expectNothing(
      players.mapPlayer.client,
      players.lobbyMate.client,
      players.otherMode.client
    );
  });

  it('should announce a stage WR to the lobby but not the map', async () => {
    const players = await setUpPlayers();

    await submitRun({ trackType: TrackType.STAGE });

    const msg = await expectAnnouncement(players.lobbyMate.client);
    assert.equal(msg.reasons, RunAnnouncementReason.LOBBY);
    assert.equal(msg.trackType, TrackType.STAGE);
    assert.equal(msg.isWR, true);
    await expectAnnouncement(players.spectator.client);
    await expectAnnouncement(players.otherMode.client);

    await expectNothing(players.mapPlayer.client);
  });

  it('should only announce to map lobby members in the same gamemode', async () => {
    const inMapLobby = (gamemode: Gamemode) => ({
      ...inLobby(map.id, gamemode),
      isMapLobby: true
    });
    const runnerClient = await WebsocketTestClient.connect(wsUrl, runnerToken);
    openClients.push(runnerClient);
    await runnerClient.sendAndAwait('status.update', inMapLobby(Gamemode.AHOP));
    const sameMode = await player(inMapLobby(Gamemode.AHOP));
    const otherMode = await player(inMapLobby(Gamemode.BHOP));

    await submitRun({ trackType: TrackType.STAGE });

    const msg = await expectAnnouncement(sameMode.client);
    assert.equal(msg.reasons, RunAnnouncementReason.LOBBY);
    await expectNothing(otherMode.client);
  });

  it('should not announce a stage PB to the lobby', async () => {
    const other = await db.createUser();
    await createRun(other.id, 0.001, TrackType.STAGE);
    const players = await setUpPlayers();

    await submitRun({ trackType: TrackType.STAGE });

    await expectAnnouncement(players.spectator.client);
    await expectNothing(
      players.mapPlayer.client,
      players.lobbyMate.client,
      players.otherMode.client
    );
  });
});
