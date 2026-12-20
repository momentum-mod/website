import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { Leaderboard, LeaderboardRun, User } from '@momentum/db';
import { ClientContext, Result } from 'iovalkey';
import {
  ActivityType,
  CompatibleStyles,
  GamemodeStyles,
  KillswitchType,
  runPath,
  RunValidationError,
  RunValidationErrorType,
  Style,
  TrackType,
  XpGain
} from '@momentum/constants';
import { FileStoreService } from '../../filestore/file-store.service';
import { XpSystemsService } from '../../xp-systems/xp-systems.service';
import {
  CompletedRunDto,
  CreateRunSessionDto,
  DtoFactory,
  RunSessionIdDto,
  UpdateRunSessionDto,
  XpGainDto
} from '../../../dto';
import { KillswitchService } from '../../killswitch/killswitch.service';
import { EXTENDED_PRISMA_SERVICE } from '../../database/db.constants';
import {
  ExtendedPrismaService,
  ExtendedPrismaServiceTransaction
} from '../../database/prisma.extension';
import { MapsService } from '../../maps/maps.service';
import {
  CompletedRunSession,
  ProcessedRun,
  RunSession,
  RunSessionTimestamp
} from './run-session.interface';
import { RunProcessor } from './run-processor.class';
import { ValkeyService } from '../../valkey/valkey.service';
import { RunFileStoreService } from '../../filestore/run-file-store.service';
import { LeaderboardRunsDbService } from '../../runs/leaderboard-runs-db.service';
import {
  isRankPointsEligible,
  RankingService
} from '../../ranking/ranking.service';
import { getRankPoints } from '@momentum/xp-systems';
import { TrackStatsService } from '../../stats/track-stats.service';
import {
  closedSessionDelta,
  MapTimeDelta,
  MAX_ATTEMPT_DURATION_MS,
  parseSessionStatsState,
  runDuration
} from '../../stats/track-stats.util';

@Injectable()
export class RunSessionService implements OnModuleInit {
  private readonly logger = new Logger(RunSessionService.name);

  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService,
    private readonly fileStoreService: RunFileStoreService,
    private readonly valkey: ValkeyService,
    private readonly xpSystems: XpSystemsService,
    private readonly mapsService: MapsService,
    private readonly leaderboardRunsDbService: LeaderboardRunsDbService,
    private readonly killswitch: KillswitchService,
    private readonly rankingService: RankingService,
    private readonly trackStats: TrackStatsService
  ) {}

  onModuleInit() {
    this.valkey.defineCommand('closeRunSession', {
      numberOfKeys: 1,
      lua: CLOSE_SESSION_SCRIPT
    });
    this.valkey.defineCommand('closeRunMapTime', {
      numberOfKeys: 1,
      lua: CLOSE_MAP_TIME_SCRIPT
    });
  }

  //#region Run Session (game WebSocket)

  /**
   * Start a new session for the user on a leaderboard, clearing any existing
   * session for the same track first.
   */
  async createSession(
    userID: number,
    data: CreateRunSessionDto,
    connectionID = ''
  ): Promise<(RunSession & { id: number }) | { error: string }> {
    // When run submission is disabled, refuse to start new sessions
    if (await this.killswitch.checkKillswitch(KillswitchType.RUN_SUBMISSION)) {
      this.logger.warn(
        `createSession: blocked by RUN_SUBMISSION killswitch (userID=${userID})`
      );
      return { error: 'Run submission is currently disabled' };
    }

    const leaderboardData = {
      mapID: data.mapID,
      gamemode: data.gamemode,
      trackType: data.trackType,
      trackNum: data.trackNum
    };

    if (!(await this.db.leaderboard.exists({ where: leaderboardData }))) {
      this.logger.warn(
        `createSession: leaderboard not found (userID=${userID}, mapID=${data.mapID}, gamemode=${data.gamemode}, trackType=${data.trackType}, trackNum=${data.trackNum})`
      );
      return { error: 'Leaderboard does not exist' };
    }

    // Runs still open on another map were abandoned, so stop them counting time
    await this.closeSessionsForStats(userID, {
      exceptMapID: data.mapID,
      discard: true
    });

    const sessionKey = idKey(userID);
    const sessionIDs = await this.valkey.lrange(sessionKey, 0, -1);
    const replaced: Record<string, string>[] = [];
    for (const sessionID of sessionIDs) {
      const session = await this.valkey.hgetall(dataKey(sessionID));
      if (
        session &&
        Number(session.userID) === userID &&
        Number(session.trackType) === data.trackType &&
        Number(session.trackNum) === data.trackNum
      ) {
        const closed = await this.valkey.closeRunSession(
          dataKey(sessionID),
          userID,
          ''
        );
        if (typeof closed !== 'number' && closed.length > 0) {
          replaced.push(toRecord(closed));
        }
        await Promise.all([
          this.valkey.lrem(sessionKey, 0, sessionID),
          this.valkey.del(dataKey(sessionID)),
          this.valkey.del(timestampKey(sessionID))
        ]);
      }
    }

    const id = await this.valkey.incr(COUNTER_KEY);
    const createdAt = Date.now();
    const createdAtDate = new Date(createdAt);

    await Promise.all([
      this.valkey.lpush(sessionKey, id),
      this.valkey.hset(dataKey(id), {
        userID,
        createdAt,
        ...leaderboardData,
        conn: connectionID,
        mt: 1
      }),
      this.valkey.lpush(
        timestampKey(id),
        serializeTimestamp(1, 1, 0, createdAt)
      ),
      this.openMapTime(userID, data.mapID, createdAt)
    ]);

    // Starting again on the same track ends the previous attempt
    for (const session of replaced) {
      await this.accountClosedSession(userID, session, createdAt, false);
    }

    this.logger.log(
      `createSession: created session (sessionID=${id}, userID=${userID}, mapID=${data.mapID})`
    );
    return {
      id,
      userID,
      createdAt: createdAtDate,
      ...leaderboardData,
      timestamps: [
        { majorNum: 1, minorNum: 1, time: 0, createdAt: createdAtDate }
      ]
    };
  }

  /**
   * Append a timestamp/split to an existing session.
   */
  async updateSession(
    userID: number,
    data: UpdateRunSessionDto
  ): Promise<null | { error: string }> {
    const storedUserID = await this.valkey.hget(
      dataKey(data.sessionID),
      'userID'
    );

    if (!storedUserID || Number(storedUserID) !== userID) {
      this.logger.warn(
        `updateSession: invalid session (sessionID=${data.sessionID}, userID=${userID})`
      );
      return { error: 'Invalid session' };
    }

    await this.valkey.lpush(
      timestampKey(data.sessionID),
      serializeTimestamp(data.majorNum, data.minorNum, data.time, Date.now())
    );

    this.logger.log(
      `updateSession: timestamp added (sessionID=${data.sessionID}, userID=${userID}, majorNum=${data.majorNum}, minorNum=${data.minorNum}, time=${data.time})`
    );
    return null;
  }

  /**
   * Discard a session and its data entirely.
   */
  async invalidateSession(
    userID: number,
    data: RunSessionIdDto
  ): Promise<null | { error: string }> {
    const closed = await this.valkey.closeRunSession(
      dataKey(data.sessionID),
      userID,
      ''
    );

    if (typeof closed === 'number') {
      this.logger.warn(
        `invalidateSession: invalid session (sessionID=${data.sessionID}, userID=${userID})`
      );
      return { error: 'Invalid session' };
    }

    if (closed.length > 0) {
      await this.accountClosedSession(
        userID,
        toRecord(closed),
        Date.now(),
        false
      );
    }

    await Promise.all([
      this.valkey.lrem(idKey(userID), 0, data.sessionID),
      this.valkey.del(dataKey(data.sessionID)),
      this.valkey.del(timestampKey(data.sessionID))
    ]);

    this.logger.log(
      `invalidateSession: session deleted (sessionID=${data.sessionID}, userID=${userID})`
    );
    return null;
  }

  /**
   * Mark a session ended and hand ownership of its data to the replay upload
   * (HTTP), which finalises and deletes it.
   */
  async endSession(
    userID: number,
    data: RunSessionIdDto
  ): Promise<null | { error: string }> {
    const closed = await this.valkey.closeRunSession(
      dataKey(data.sessionID),
      userID,
      ''
    );

    // This event and the replay upload (HTTP POST /session/run/:id/end) race and
    // can arrive in either order. If the session is already gone the upload won
    // the race and consumed it - that's the expected terminal state, so ack
    // without warning rather than treating it as an invalid session.
    if (closed === CloseResult.MISSING) {
      return null;
    }

    if (closed === CloseResult.NOT_OWNED) {
      this.logger.warn(
        `endSession: invalid session (sessionID=${data.sessionID}, userID=${userID})`
      );
      return { error: 'Invalid session' };
    }

    if (closed.length > 0) {
      await this.accountClosedSession(
        userID,
        toRecord(closed),
        Date.now(),
        true
      );
    }

    // Don't delete the session data/timestamps here: the replay upload still
    // needs them to validate and process the run, and may not have arrived yet.
    // Instead mark the session ended, drop it from the user's active list, and
    // set a TTL so the data is reaped if the upload never arrives (e.g. the
    // client crashed after ending but before uploading). completeSession owns
    // the final deletion once it has processed the run.
    await Promise.all([
      this.valkey.lrem(idKey(userID), 0, data.sessionID),
      this.valkey.hset(dataKey(data.sessionID), 'ended', 1),
      this.valkey.expire(dataKey(data.sessionID), ENDED_SESSION_TTL_SECONDS),
      this.valkey.expire(
        timestampKey(data.sessionID),
        ENDED_SESSION_TTL_SECONDS
      )
    ]);

    this.logger.log(
      `endSession: session ended, awaiting replay upload (sessionID=${data.sessionID}, userID=${userID})`
    );
    return null;
  }

  /**
   * Count the stats of the user's open sessions that match, as if they'd been
   * abandoned now.
   *
   * @param connectionID Only sessions created by this connection
   * @param exceptMapID Only sessions on other maps
   * @param discard Delete the sessions too, rather than keeping them for an
   *                upload in flight or a reconnecting client
   */
  async closeSessionsForStats(
    userID: number,
    {
      connectionID = '',
      exceptMapID,
      discard = false
    }: { connectionID?: string; exceptMapID?: number; discard?: boolean } = {}
  ): Promise<void> {
    try {
      const ids = await this.valkey.lrange(idKey(userID), 0, -1);
      if (ids.length === 0) return;

      const pipeline = this.valkey.pipeline();
      for (const id of ids) pipeline.hget(dataKey(id), 'mapID');
      const mapIDs = await pipeline.exec();

      const now = Date.now();
      for (const [i, id] of ids.entries()) {
        if (exceptMapID != null && Number(mapIDs[i][1]) === exceptMapID)
          continue;
        const closed = await this.valkey.closeRunSession(
          dataKey(id),
          userID,
          connectionID
        );
        if (typeof closed !== 'number' && closed.length > 0) {
          await this.accountClosedSession(userID, toRecord(closed), now, false);
        }
        if (discard && closed !== CloseResult.NOT_OWNED) {
          await Promise.all([
            this.valkey.lrem(idKey(userID), 0, id),
            this.valkey.del(dataKey(id), timestampKey(id))
          ]);
        }
      }
    } catch (error) {
      this.logger.error(
        `closeSessionsForStats: failed (userID=${userID})`,
        error
      );
    }
  }

  /** Buffer the stats for a session that just stopped, given its stored data. */
  private async accountClosedSession(
    userID: number,
    stored: Record<string, string>,
    closedAt: number,
    finished: boolean
  ): Promise<void> {
    const mapTime = stored.mt
      ? await this.closeMapTime(userID, closedAt)
      : undefined;
    await this.trackStats.buffer(
      userID,
      [closedSessionDelta(parseSessionStatsState(stored), closedAt, finished)],
      mapTime
    );
  }

  /** Count a new session towards the user's time on its map. */
  private async openMapTime(userID: number, mapID: number, createdAt: number) {
    const key = mapTimeKey(userID);
    const [[, open], [, map]] = (await this.valkey
      .multi()
      .hincrby(key, 'n', 1)
      .hget(key, 'map')
      .exec()) as [[Error | null, number], [Error | null, string | null]];
    // Also resets a count left over from another map's lost sessions
    if (open === 1 || map !== String(mapID)) {
      await this.valkey.hset(key, { n: 1, since: createdAt, map: mapID });
    }
    await this.valkey.pexpire(key, MAX_ATTEMPT_DURATION_MS);
  }

  /**
   * Stop a session counting towards the user's time on its map. Returns the
   * map time to add once none of their sessions are left open, so overlapping
   * sessions count once.
   */
  private async closeMapTime(
    userID: number,
    closedAt: number
  ): Promise<MapTimeDelta | undefined> {
    const opened = await this.valkey.closeRunMapTime(mapTimeKey(userID));
    if (!opened) return undefined;
    const [mapID, since] = opened;
    return { mapID: Number(mapID), time: runDuration(Number(since), closedAt) };
  }

  //#endregion

  //#region Complete Session

  async completeSession(
    userID: number,
    sessionID: number,
    replay?: Buffer
  ): Promise<CompletedRunDto[]> {
    const [storedUserID, storedMapID] = await this.valkey.hmget(
      dataKey(sessionID),
      'userID',
      'mapID'
    );

    if (Sentry.isInitialized()) {
      Sentry.setTag('session_id', sessionID);
    }

    if (!storedUserID || Number(storedUserID) !== userID) {
      if (Sentry.isInitialized()) {
        Sentry.getCurrentScope().setLevel('log');
        Sentry.captureException('Invalid session ID on run end');
      }
      throw new BadRequestException('Invalid session');
    }

    // Check user has read permissions for this map. Someone *could* actually
    // start/update a session on this map through weird API calls, but that'd be
    // completely pointless since we block actual submission here.
    const map = await this.mapsService.getMapAndCheckReadAccess({
      mapID: Number(storedMapID),
      userID,
      include: { currentVersion: true }
    });

    const user = await this.db.user.findUnique({ where: { id: userID } });

    // Reads and deletes the session in one transaction, so if the same session
    // is submitted twice at once (e.g. a client retrying an upload that timed
    // out), only one gets its data and the run isn't counted twice.
    const [[hashErr, storedSession], [listErr, storedTimestamps]] =
      (await this.valkey
        .multi()
        .hgetall(dataKey(sessionID))
        .lrange(timestampKey(sessionID), 0, -1)
        .del(dataKey(sessionID), timestampKey(sessionID))
        .lrem(idKey(userID), 0, sessionID)
        .exec()) as [
        [Error | null, Record<string, string>],
        [Error | null, string[]]
      ];
    if (hashErr || listErr) throw hashErr ?? listErr;
    if (!storedSession.userID) {
      throw new BadRequestException('Invalid session');
    }

    // The upload can beat runsession.end. Counted even if the run is invalid.
    if (!storedSession.counted) {
      await this.accountClosedSession(userID, storedSession, Date.now(), true);
    }

    const session: RunSession = {
      mapID: Number(storedSession.mapID),
      userID,
      gamemode: Number(storedSession.gamemode),
      trackType: Number(storedSession.trackType),
      trackNum: Number(storedSession.trackNum),
      id: sessionID,
      // `lpush` prepends, so the list comes back newest-first; sort it into
      // chronological order.
      timestamps: storedTimestamps
        .map(deserializeTimestamp)
        .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      createdAt: new Date(storedSession.createdAt)
    };

    session.mmap = map;
    session.user = user;

    const processedRun = RunSessionService.processSubmittedRun(
      replay,
      session as CompletedRunSession,
      user
    );

    const compatibleStyles = CompatibleStyles.get(processedRun.style).filter(
      (style) => GamemodeStyles.get(processedRun.gamemode)?.has(style)
    );

    // Submit runs for all compatible styles
    const allStyles = [processedRun.style, ...compatibleStyles];
    const results = await Promise.all(
      allStyles.map((style) =>
        this.saveSubmittedRun(processedRun, replay, style)
      )
    );

    // Once per submission, whatever styles it was saved to
    await this.trackStats.buffer(userID, [
      {
        mapID: processedRun.mapID,
        gamemode: processedRun.gamemode,
        trackType: processedRun.trackType,
        trackNum: processedRun.trackNum,
        attempts: 0,
        time: 0,
        completed: true
      }
    ]);
    await this.trackStats.flush(userID);

    return results;
  }

  private static processSubmittedRun(
    replay: Buffer,
    session: CompletedRunSession,
    user: User
  ): ProcessedRun {
    try {
      // Make a new run processor instance. This wraps the gritty part of replay
      // parsing then perform a bunch of validations
      const processor = RunProcessor.parse(replay, session, user);

      // Check the session timestamps are in order
      processor.validateSessionTimestamps();

      // Validate replay file header against session data
      processor.validateReplayHeader();

      processor.validateRunSplits();

      return processor.getProcessed();
    } catch (error) {
      if (error instanceof RunValidationError) {
        throw new BadRequestException({
          message: `Run validation failed: ${error.message}`,
          code: error.code
        });
      } else throw error;
    }
  }

  private async saveSubmittedRun(
    submittedRun: ProcessedRun,
    replayBuffer: Buffer,
    style: Style
  ): Promise<CompletedRunDto> {
    const [existingRun] = await this.leaderboardRunsDbService.getRankedRuns({
      mapID: submittedRun.mapID,
      gamemode: submittedRun.gamemode,
      trackType: submittedRun.trackType,
      trackNum: submittedRun.trackNum,
      style: style,
      userIDs: [submittedRun.userID],
      take: 1,
      includeSplits: true
    });

    const isPB = !(existingRun && existingRun.time < submittedRun.time);

    const replayHash = FileStoreService.getHashForBuffer(replayBuffer);
    // We have two quite expensive, independent operations here, including a
    // file store. So we may as well run in parallel and await them both.
    const [
      { newPB, xpGain, isWR, lastPB, totalRuns, worldRecord, leaderboard }
    ] = await Promise.all([
      this.db.$transaction((tx) =>
        this.updateLeaderboards(
          tx,
          submittedRun,
          style,
          isPB,
          existingRun,
          replayHash
        )
      ),
      isPB
        ? this.updateReplayFiles(
            replayBuffer,
            replayHash,
            existingRun?.replayHash
          )
        : Promise.resolve()
    ]);

    if (isPB && isRankPointsEligible(leaderboard)) {
      const lb = {
        mapID: submittedRun.mapID,
        gamemode: submittedRun.gamemode,
        trackType: submittedRun.trackType,
        trackNum: submittedRun.trackNum,
        style
      };

      // Computed directly so the player sees it before the ladder updates
      const scoring = await this.rankingService.getTrackScoring(lb);
      if (scoring) {
        newPB.points = getRankPoints(
          newPB.rank,
          totalRuns,
          scoring.tier,
          scoring.weight
        );
      }

      await this.rankingService.queueLeaderboardUpdates([lb]);
    }

    if (isWR) {
      await this.db.activity.create({
        data: {
          type: ActivityType.WR_ACHIEVED,
          userID: submittedRun.userID,
          data: submittedRun.mapID
        }
      });
    } else if (isPB) {
      await this.db.activity.create({
        data: {
          type: ActivityType.PB_ACHIEVED,
          userID: submittedRun.userID,
          data: submittedRun.mapID
        }
      });
    }

    return DtoFactory(CompletedRunDto, {
      time: submittedRun.time,
      style,
      isNewPersonalBest: isPB,
      isNewWorldRecord: isWR,
      xp: xpGain,
      newPersonalBest: newPB,
      lastPersonalBest: lastPB,
      worldRecord,
      totalRuns
    });
  }

  private async updateLeaderboards(
    tx: ExtendedPrismaServiceTransaction,
    submittedRun: ProcessedRun,
    style: Style,
    isPB: boolean,
    existingRun?: LeaderboardRun,
    replayHash?: string
  ): Promise<{
    newPB?: LeaderboardRun & { rank?: number; points?: number };
    lastPB?: LeaderboardRun;
    isWR: boolean;
    worldRecord?: LeaderboardRun;
    totalRuns: number;
    xpGain: XpGainDto;
    leaderboard: Leaderboard;
  }> {
    const leaderboardWhere = {
      mapID: submittedRun.mapID,
      gamemode: submittedRun.gamemode,
      trackType: submittedRun.trackType,
      trackNum: submittedRun.trackNum,
      style: style
    };

    const leaderboard = await tx.leaderboard.findUnique({
      where: { mapID_gamemode_trackType_trackNum_style: leaderboardWhere }
    });

    // Doing XP and stats first, as we do this regardless of if you PBed or not
    const cosXPGain = this.xpSystems.getCosmeticXpForCompletion(
      leaderboard.tier,
      leaderboard.trackType,
      leaderboard.linear,
      isPB
    );

    const userStats = await tx.userStats.findUnique({
      where: { userID: submittedRun.userID }
    });

    if (!userStats)
      throw new InternalServerErrorException('User stats not found');

    const currentLevel = userStats.level;
    const nextLevel = currentLevel + 1;

    // We want a 64 rather than 32 bit int in the DB, but in reality a user
    // should never exceed MAX_SAFE_INTEGER (2^53). Warn us just in case that's
    // ever about to happen.
    const currentCosXp = Number(userStats.cosXP);
    if (currentCosXp >= Number.MAX_SAFE_INTEGER)
      throw new InternalServerErrorException(
        `User ${submittedRun.userID} is exceeding the maximum cosmetic XP a JS number can handle accurately!!`
      );

    let gainedLevels = 0;
    let requiredXP = this.xpSystems.getCosmeticXpForLevel(nextLevel);
    while (
      requiredXP > -1 &&
      Number(userStats.cosXP) + cosXPGain >= requiredXP
    ) {
      gainedLevels++;
      requiredXP = this.xpSystems.getCosmeticXpForLevel(
        nextLevel + gainedLevels
      );
    }

    const xpGain: XpGain = {
      cosXP: {
        gainLvl: gainedLevels,
        oldXP: Number(userStats.cosXP),
        gainXP: cosXPGain
      }
    };

    await tx.userStats.update({
      where: { userID: submittedRun.userID },
      data: {
        totalJumps: { increment: submittedRun.splits.trackStats.jumps },
        totalStrafes: { increment: submittedRun.splits.trackStats.strafes },
        level: { increment: gainedLevels },
        cosXP: { increment: cosXPGain },
        runsSubmitted: { increment: 1 },
        mapsCompleted:
          submittedRun.trackType === TrackType.MAIN && !existingRun
            ? { increment: 1 }
            : undefined
      }
    });

    const [existingWorldRecord] =
      await this.leaderboardRunsDbService.getRankedRuns({
        transaction: tx,
        mapID: submittedRun.mapID,
        gamemode: submittedRun.gamemode,
        trackType: submittedRun.trackType,
        trackNum: submittedRun.trackNum,
        style: style,
        skip: 0,
        take: 1,
        includeSplits: true
      });

    const isWR =
      !existingWorldRecord || existingWorldRecord?.time > submittedRun.time;

    // If it's a PB we're be creating or updating a rank, then shifting all the
    // other affected rank
    let totalRuns = await tx.leaderboardRun.count({
      where: leaderboardWhere
    });

    if (!isPB) {
      return {
        xpGain,
        isWR: false,
        totalRuns,
        lastPB: existingRun,
        worldRecord: existingWorldRecord,
        leaderboard
      };
    }

    // If we don't have an existing run but we're a PB, increment totalRuns
    // now we're about to add a new one.
    if (!existingRun) {
      totalRuns++;
    }

    const pastRun = await tx.pastRun.create({
      data: {
        userID: submittedRun.userID,
        mapID: submittedRun.mapID,
        gamemode: submittedRun.gamemode,
        trackType: submittedRun.trackType,
        trackNum: submittedRun.trackNum,
        style: style,
        time: submittedRun.time
      }
    });

    // We could use a Prisma upsert here but we already know if the existing
    // rank exists or not
    let newPB: LeaderboardRun & { rank?: number; points?: number };
    if (existingRun) {
      newPB = await tx.leaderboardRun.update({
        where: {
          userID_gamemode_style_mapID_trackType_trackNum: {
            userID: existingRun.userID,
            mapID: existingRun.mapID,
            gamemode: existingRun.gamemode,
            trackType: existingRun.trackType,
            trackNum: existingRun.trackNum,
            style: style
          }
        },
        data: {
          time: submittedRun.time,
          replayHash,
          splits: submittedRun.splits,
          pastRunID: pastRun.id,
          createdAt: pastRun.createdAt
        }
      });
    } else {
      newPB = await tx.leaderboardRun.create({
        data: {
          userID: submittedRun.userID,
          mapID: submittedRun.mapID,
          gamemode: submittedRun.gamemode,
          trackType: submittedRun.trackType,
          trackNum: submittedRun.trackNum,
          style: style,
          time: submittedRun.time,
          splits: submittedRun.splits,
          replayHash,
          pastRunID: pastRun.id,
          createdAt: pastRun.createdAt
        }
      });
    }

    newPB.rank = await this.leaderboardRunsDbService.getUserRank({
      transaction: tx,
      mapID: submittedRun.mapID,
      gamemode: submittedRun.gamemode,
      trackType: submittedRun.trackType,
      trackNum: submittedRun.trackNum,
      style: style,
      userID: submittedRun.userID
    });

    return {
      xpGain,
      totalRuns,
      newPB,
      lastPB: existingRun,
      isWR,
      worldRecord: isWR ? newPB : existingWorldRecord,
      leaderboard
    };
  }

  private async updateReplayFiles(
    buffer: Buffer,
    hash: string,
    oldHash?: string
  ): Promise<void> {
    try {
      await this.fileStoreService.storeFile(buffer, runPath(hash));
      // Delete old PB replay if exists
      if (oldHash) await this.fileStoreService.deleteFile(runPath(oldHash));
    } catch {
      throw new RunValidationError(RunValidationErrorType.INTERNAL_ERROR);
    }
  }

  //#endregion
}

//#region Valkey Keys

const COUNTER_KEY = 'runsess:counter';

// How long an ended session's data/timestamps are kept alive waiting for the
// replay upload (HTTP) to arrive and process it, before being reaped. Generous
// enough to cover a slow upload of a large replay on a poor connection.
const ENDED_SESSION_TTL_SECONDS = 5 * 60;

function idKey(userID: number): string {
  return `runsess:id:${userID}`;
}

/** Open session count (`n`) and when the first opened (`since`) on a map */
function mapTimeKey(userID: number): string {
  return `runsess:map:${userID}`;
}

function dataKey(sessionID: string | number): string {
  return `runsess:dat:${sessionID}`;
}

function timestampKey(sessionID: string | number): string {
  return `runsess:ts:${sessionID}`;
}

function serializeTimestamp(
  majorNum: number,
  minorNum: number,
  time: number,
  createdAt: number
): string {
  return `${majorNum},${minorNum},${time},${createdAt}`;
}

function deserializeTimestamp(str: string): RunSessionTimestamp {
  const [majorNum, minorNum, time, createdAt] = str.split(',');
  return {
    majorNum: Number(majorNum),
    minorNum: Number(minorNum),
    time: Number(time),
    createdAt: new Date(Number(createdAt))
  };
}

//#endregion

/** An HGETALL-style flat field/value list as an object */
function toRecord(fields: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) {
    record[fields[i]] = fields[i + 1];
  }
  return record;
}

enum CloseResult {
  MISSING = 0,
  NOT_OWNED = -1
}

/**
 * KEYS: data key
 * ARGV: userID, connectionID (or '' for any)
 *
 * Marks the session's stats as counted, returning its data (as HGETALL's flat
 * field/value list) if this call is the one that did, or an empty list if
 * something else already had. Returns {@link CloseResult.MISSING} if there's
 * no such session, or {@link CloseResult.NOT_OWNED} if it isn't the user's or
 * wasn't created by the given connection.
 *
 * Every way a session stops must go through this or the upload's claim in
 * completeSession, so its stats are counted exactly once.
 */
const CLOSE_SESSION_SCRIPT = `
local owner = redis.call('HGET', KEYS[1], 'userID')
if not owner then return 0 end
if owner ~= ARGV[1] then return -1 end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'conn') ~= ARGV[2] then
  return -1
end
if redis.call('HSETNX', KEYS[1], 'counted', 1) == 0 then return {} end
return redis.call('HGETALL', KEYS[1])
`;

/**
 * KEYS: user's map time key
 *
 * Counts one of the user's sessions as closed. Returns the map ID and when the
 * first of their open sessions opened once none are left, otherwise nil.
 */
const CLOSE_MAP_TIME_SCRIPT = `
local n = redis.call('HINCRBY', KEYS[1], 'n', -1)
if n > 0 then return nil end
local open = redis.call('HMGET', KEYS[1], 'map', 'since')
redis.call('DEL', KEYS[1])
if not open[1] or not open[2] then return nil end
return open
`;

declare module 'iovalkey' {
  interface RedisCommander<Context extends ClientContext> {
    /** {@link CLOSE_SESSION_SCRIPT}, registered in {@link RunSessionService.onModuleInit}. */
    closeRunSession(
      dataKey: string,
      userID: number,
      connectionID: string
    ): Result<CloseResult | string[], Context>;

    /** {@link CLOSE_MAP_TIME_SCRIPT}, registered in {@link RunSessionService.onModuleInit}. */
    closeRunMapTime(
      mapTimeKey: string
    ): Result<[string, string] | null, Context>;
  }
}
