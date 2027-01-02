import { ParsedResponse, RequestUtil } from './request.util';
import {
  Gamemode,
  RunSplits,
  TickIntervals,
  TrackType
} from '@momentum/constants';
import { sleep } from '@momentum/util-fn';
import * as ReplayFile from '@momentum/formats/replay';
import * as ValidationFile from '@momentum/formats/validation';
import Valkey from 'iovalkey';

const DEFAULT_DELAY_MS = 10;

export interface RunTesterProps {
  token?: string;
  userID: number;
  mapID: number;
  mapName: string;
  mapHash: string;
  steamID: bigint;
  playerName: string;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: number;
}

/**
 * Testing utility which fires run timestamp update calls to the server, then
 * generates replay header and splits in sync with the server's run updates.
 */
export class RunTester {
  props: RunTesterProps;

  sessionID: number;

  startTime: number;
  currTime: number;

  curMajor: number;
  curMinor: number;

  replayBuffer = Buffer.alloc(4000);
  /** The validation file that endRun sent, if it sent one. */
  validationFile?: Buffer;
  segments: RunSplits.Segment[] = [];

  private req: RequestUtil;
  private valkey: Valkey;

  constructor(req: RequestUtil, valkey: Valkey, props: RunTesterProps) {
    this.req = req;
    this.valkey = valkey;
    this.props = props;
  }

  static async run(args: {
    req: RequestUtil;
    valkey: Valkey;
    props: RunTesterProps;
    segments: number[]; // array of number of minor checkpoints. 4 cp linear would be [0, 0, 0, 0]
    delay?: number;
    majorStart?: number;
    validation?: Partial<ValidationFile.ValidationHeader>;
  }) {
    const runTester = new RunTester(args.req, args.valkey, args.props);

    await runTester.startRun({ majorStart: args.majorStart });

    await runTester.doSegment(args.segments, args.delay ?? DEFAULT_DELAY_MS);

    return runTester.endRun({
      delay: args.delay ?? DEFAULT_DELAY_MS,
      validation: args.validation
    });
  }

  async startRun(args?: { majorStart?: number }) {
    this.curMajor = args?.majorStart ?? 1;
    this.curMinor = 1;
    this.startTime = Date.now();

    // In production sessions are created over the WebSocket game connection
    // (GameConnectionGateway#createSession). Tests don't run a WS client, so we
    // write the session straight to Valkey using the same key schema.
    this.sessionID = await this.valkey.incr('runsess:counter');
    await Promise.all([
      this.valkey.lpush(`runsess:id:${this.props.userID}`, this.sessionID),
      this.valkey.hset(`runsess:dat:${this.sessionID}`, {
        userID: this.props.userID,
        createdAt: this.startTime,
        mapID: this.props.mapID,
        gamemode: this.props.gamemode,
        trackType: this.props.trackType,
        trackNum: this.props.trackNum
      }),
      this.valkey.lpush(
        `runsess:ts:${this.sessionID}`,
        `1,1,0,${this.startTime}`
      )
    ]);

    this.segments.push({
      subsegments: [
        {
          velocityWhenReached: { x: 0, y: 0, z: 0 },
          timeReached: 0,
          minorNum: 1,
          stats: {
            jumps: 0,
            strafes: 0,
            horizontalDistanceTravelled: 0,
            overallDistanceTravelled: 0,
            maxOverallSpeed: 0,
            maxHorizontalSpeed: 0
          }
        }
      ],
      segmentStats: {
        jumps: 0,
        strafes: 0,
        horizontalDistanceTravelled: 0,
        overallDistanceTravelled: 0,
        maxOverallSpeed: 0,
        maxHorizontalSpeed: 0
      },
      checkpointsOrdered: true,
      effectiveStartVelocity: { x: 0, y: 0, z: 0 }
    });
  }

  async doSegment(segments: number[], delay = DEFAULT_DELAY_MS) {
    for (const [index, segment] of segments.entries()) {
      // Segment 1 start done in startRun
      if (index > 0) {
        await this.startMajor({ delay });
      }

      for (let j = 0; j < segment; j++) {
        await this.doMinor({ delay });
      }
    }
  }

  async doMinor(args?: { delay?: number; setMinor?: number }) {
    this.curMinor = args?.setMinor ?? this.curMinor + 1;
    return this.doUpdate(false, args?.delay ?? DEFAULT_DELAY_MS);
  }

  async startMajor(args?: {
    delay?: number;
    setMajor?: number;
    setMinor?: number;
  }) {
    this.curMajor = args?.setMajor ?? this.curMajor + 1;
    this.curMinor = args?.setMinor ?? 1;
    return this.doUpdate(true, args?.delay ?? DEFAULT_DELAY_MS);
  }

  async doUpdate(isNewSegment: boolean, delay = DEFAULT_DELAY_MS) {
    // Wish we could use Jest fake timers here, but won't work with a live DB,
    // as we rely on createdAt values generated from Prisma/Postgres
    await sleep(delay);

    this.currTime = Date.now();
    const timeTotal = Date.now() - this.startTime;

    // Mirrors GameConnectionGateway#updateSession: push a timestamp string of
    // form <majorNum>,<minorNum>,<time>,<createdAt> onto the session's list.
    await this.valkey.lpush(
      `runsess:ts:${this.sessionID}`,
      `${this.curMajor},${this.curMinor},${timeTotal},${Date.now()}`
    );

    const subseg: RunSplits.Subsegment = {
      velocityWhenReached: { x: 0, y: 0, z: 0 },
      timeReached: timeTotal / 1000,
      minorNum: this.curMinor,
      stats: {
        jumps: 0,
        strafes: 0,
        horizontalDistanceTravelled: 0,
        overallDistanceTravelled: 0,
        maxOverallSpeed: 0,
        maxHorizontalSpeed: 0
      }
    };

    if (isNewSegment) {
      this.segments.push({
        effectiveStartVelocity: { x: 0, y: 0, z: 0 },
        checkpointsOrdered: true,
        segmentStats: {
          jumps: 0,
          strafes: 0,
          horizontalDistanceTravelled: 0,
          overallDistanceTravelled: 0,
          maxOverallSpeed: 0,
          maxHorizontalSpeed: 0
        },
        subsegments: [subseg]
      });
    } else {
      this.segments.at(-1).subsegments.push(subseg);
    }
  }

  async endRun(args?: {
    delay?: number;
    beforeSubmit?: (self: RunTester) => void;
    beforeSave?: (self: RunTester) => void;
    /**
     * Send a validation file of the run along with the replay, with these
     * fields of its header changed.
     */
    validation?: Partial<ValidationFile.ValidationHeader>;
  }): Promise<ParsedResponse> {
    const delay = args?.delay ?? DEFAULT_DELAY_MS;

    await sleep(delay);
    const timeTotal = Date.now() - this.startTime;

    const header: ReplayFile.ReplayHeader = {
      magic: ReplayFile.REPLAY_MAGIC,
      formatVersion: ReplayFile.REPLAY_VERSION,
      timestamp: Date.now(),
      mapName: this.props.mapName,
      mapHash: this.props.mapHash,
      gamemode: this.props.gamemode,
      compression: 1,
      tickInterval: TickIntervals.get(this.props.gamemode),
      playerSteamID: this.props.steamID,
      playerName: this.props.playerName,
      trackType: this.props.trackType,
      trackNum: this.props.trackNum,
      style: this.props.style,
      runTime: timeTotal / 1000,
      mapResetFrames: [0]
    };

    const splits: RunSplits.Splits = {
      segments: this.segments,
      trackStats: {
        maxHorizontalSpeed: 0,
        maxOverallSpeed: 0,
        overallDistanceTravelled: 0,
        jumps: 0,
        strafes: 0,
        horizontalDistanceTravelled: 0
      }
    };

    ReplayFile.Writer.writeHeader(header, this.replayBuffer);
    ReplayFile.Writer.writeRunSplits(splits, this.replayBuffer);

    // Pass context to callback and execute, allowing tests to manipulate all
    // sorts of nonsense. Gotta love JS!
    args?.beforeSave?.(this);

    await sleep(50);

    args?.beforeSubmit?.(this);

    if (!args?.validation)
      return this.req.postOctetStream({
        url: `session/run/${this.sessionID}/end`,
        body: this.replayBuffer,
        token: this.props.token ?? ''
      });

    this.validationFile = ValidationFile.Stubs.createValidationFile({
      mapName: header.mapName,
      mapHash: header.mapHash,
      gamemode: header.gamemode,
      style: header.style,
      trackType: header.trackType,
      trackNum: header.trackNum,
      tickInterval: header.tickInterval,
      playerSteamID: header.playerSteamID,
      runTime: header.runTime,
      ...args.validation
    });

    return this.req.postOctetStream({
      url: `session/run/${this.sessionID}/end`,
      body: Buffer.concat([this.replayBuffer, this.validationFile]),
      headers: { 'x-replay-size': String(this.replayBuffer.length) },
      token: this.props.token ?? ''
    });
  }
}
