import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import {
  Gamemode,
  LeaderboardType,
  MapStatus,
  ReportCategory,
  ReportType,
  Role,
  runPath,
  RunValidationMode,
  runValidationPath,
  RunValidationReview,
  RunValidationStatus,
  RunValidatorVerdict,
  Style,
  TrackType
} from '@momentum/constants';
import { RunTester, RunTesterProps } from '@momentum/test-utils';
import * as ReplayFile from '@momentum/formats/replay';
import * as ValidationFile from '@momentum/formats/validation';
import {
  ReportDto,
  RunValidationDto,
  RunValidationJobDto
} from '../../backend/src/app/dto';
import {
  app,
  db,
  fileStore,
  prisma,
  registerE2ETestFile,
  req,
  valkey
} from './support/e2e-environment';

describe('Run Validation', () => {
  registerE2ETestFile();

  const workerKey = process.env['RUN_VALIDATION_WORKER_KEY'];
  const headers = { 'x-validation-worker-key': workerKey };
  const sha1 = (buffer: Buffer) =>
    createHash('sha1').update(buffer).digest('hex');

  let map, user, token, config: ConfigService;
  let props: (overrides?: Partial<RunTesterProps>) => RunTesterProps;

  // Faster than the last one each time, so that every run is a personal best
  let delay: number;
  const submit = async (
    validation?: Partial<ValidationFile.ValidationHeader>,
    overrides?: Partial<RunTesterProps>
  ) => {
    delay -= 5;
    const tester = new RunTester(req, valkey, props(overrides));
    await tester.startRun();
    await tester.doSegment([1, 1], delay);
    const res = await tester.endRun({
      delay,
      validation: validation && {
        zoneHash: map.currentVersion.zoneHash,
        ...validation
      }
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return { res, tester };
  };

  const claim = (body?: object, status = 200) =>
    req.post({
      url: 'run-validation/jobs/claim',
      status,
      headers,
      body: {
        worker: 'worker-1',
        platform: ValidationFile.ValidationPlatform.WINDOWS_X64,
        ...body
      },
      validate: status === 200 ? RunValidationJobDto : undefined
    });

  const verdict = (id: number, body?: object, status = 204) =>
    req.post({
      url: `run-validation/jobs/${id}/verdict`,
      status,
      headers,
      body: {
        worker: 'worker-1',
        verdict: RunValidatorVerdict.VALID,
        code: 'finished',
        reason: 'the run finished as recorded',
        ticksSimulated: 4200,
        playSeconds: 1.5,
        validatorBuild: 'C'.repeat(40),
        validatorPlatform: ValidationFile.ValidationPlatform.WINDOWS_X64,
        ...body
      }
    });

  before(async () => {
    config = app.get(ConfigService);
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
        style: Style.BHOP_HALF_SIDEWAYS,
        type: LeaderboardType.RANKED,
        tier: 1,
        linear: true
      }
    });

    map.currentVersion.bspDownloadId = randomUUID();
    await prisma.mapVersion.update({
      where: { id: map.currentVersion.id },
      data: { bspDownloadId: map.currentVersion.bspDownloadId }
    });
  });

  beforeEach(async () => {
    delay = 100;
    [user, token] = await db.createAndLoginGameUser();
    props = (overrides) => ({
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
      playerName: 'Abstract Barry',
      ...overrides
    });
  });

  afterEach(async () => {
    config.set('runValidation.mode', RunValidationMode.SHADOW);
    await db.cleanup(
      'report',
      'adminActivity',
      'runValidation',
      'pastRun',
      'leaderboardRun',
      'user'
    );
  });

  after(() => db.cleanup('mMap'));

  describe('session/run/:sessionID/end with a validation file', () => {
    it('should store the file and leave its validation pending', async () => {
      const { res, tester } = await submit({});

      const validation = await prisma.runValidation.findFirst({
        include: { pastRuns: true }
      });
      assert.equal(validation.status, RunValidationStatus.PENDING);
      assert.equal(validation.userID, user.id);
      assert.equal(validation.mapID, map.id);
      assert.equal(validation.mapVersionID, map.currentVersion.id);
      assert.equal(validation.gamemode, Gamemode.AHOP);
      assert.equal(validation.time, res.body[0].time);
      assert.equal(validation.attempts, 0);
      assert.equal(
        validation.buildID,
        ValidationFile.Stubs.ValidationHeaderStub.buildID
      );
      assert.equal(
        validation.tickCount,
        ValidationFile.Stubs.ValidationHeaderStub.tickCount
      );
      assert.deepEqual(
        validation.pastRuns.map(({ id }) => Number(id)),
        [res.body[0].newPersonalBest.pastRunID]
      );

      // The replay is stored without the validation file that followed it
      const replayHash = sha1(tester.replayBuffer);
      assert.equal(validation.replayHash, replayHash);
      assert.equal(res.body[0].newPersonalBest.replayHash, replayHash);
      assert.ok(await fileStore.checkHash(runPath(replayHash), replayHash));

      const fileHash = sha1(tester.validationFile);
      assert.equal(validation.fileHash, fileHash);
      assert.ok(
        await fileStore.checkHash(runValidationPath(fileHash), fileHash)
      );
    });

    it('should give the runs in compatible styles one validation', async () => {
      const { res } = await submit(
        {},
        { gamemode: Gamemode.BHOP, style: Style.BHOP_HALF_SIDEWAYS }
      );

      assert.equal(res.body.length, 2);
      const validations = await prisma.runValidation.findMany({
        include: { pastRuns: true }
      });
      assert.equal(validations.length, 1);
      assert.equal(validations[0].style, Style.BHOP_HALF_SIDEWAYS);
      assert.deepEqual(
        validations[0].pastRuns.map(({ style }) => style).sort(),
        [Style.NORMAL, Style.BHOP_HALF_SIDEWAYS].sort()
      );
    });

    it('should make no validation for a run without a validation file', async () => {
      await submit();

      assert.equal(await prisma.runValidation.count(), 0);
      assert.equal((await prisma.pastRun.findFirst()).validationID, null);
    });

    it('should make no validation for a run that is no personal best', async () => {
      await submit({});
      delay = 200;
      const { res } = await submit({});

      assert.equal(res.body[0].isNewPersonalBest, false);
      assert.equal(await prisma.runValidation.count(), 1);
    });

    it('should drop the validation file when validation is off', async () => {
      config.set('runValidation.mode', RunValidationMode.OFF);
      const { res, tester } = await submit({});

      assert.equal(await prisma.runValidation.count(), 0);
      assert.equal(
        res.body[0].newPersonalBest.replayHash,
        sha1(tester.replayBuffer)
      );
      assert.equal(
        await fileStore.exists(runValidationPath(sha1(tester.validationFile))),
        false
      );
    });

    it('should accept the run but refuse a validation file of another run', async () => {
      await submit({ playerSteamID: user.steamID + 1n });

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.REFUSED);
      assert.equal(validation.code, 'run_mismatch');
    });

    it('should accept the run but refuse a malformed validation file', async () => {
      await submit({ magic: 1 });

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.REFUSED);
      assert.equal(validation.code, 'file_malformed');
      assert.equal(validation.mapVersionID, null);
    });

    it('should not support a validation file made on other zones', async () => {
      await submit({ zoneHash: 'F'.repeat(40) });

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.UNSUPPORTED);
      assert.equal(validation.code, 'zone_version');
      assert.equal(validation.mapVersionID, null);
    });

    it('should 400 for a replay size that is not within the body', async () => {
      const tester = new RunTester(req, valkey, props());
      await tester.startRun();
      await tester.doSegment([1, 1], 20);

      const res = await req.postOctetStream({
        url: `session/run/${tester.sessionID}/end`,
        body: Buffer.alloc(100),
        headers: { 'x-replay-size': '101' },
        status: 400,
        token
      });
      assert.equal(res.body.message, 'Invalid replay size');
    });
  });

  describe('run-validation/jobs/claim', () => {
    it('should hand out the oldest pending validation with what a validator needs', async () => {
      const { tester } = await submit({});
      await submit({});

      const res = await claim();

      const [first, second] = await prisma.runValidation.findMany({
        orderBy: { id: 'asc' }
      });
      assert.equal(res.body.id, Number(first.id));
      assert.equal(res.body.fileHash, sha1(tester.validationFile));
      assert.equal(res.body.mapName, map.name);
      assert.equal(res.body.bspHash, map.currentVersion.bspHash);
      assert.equal(res.body.zoneHash, map.currentVersion.zoneHash);
      assert.equal(res.body.zones, map.currentVersion.zones);
      assert.ok(
        res.body.bspDownloadURL.endsWith(
          `maps/${map.currentVersion.bspDownloadId}.bsp`
        )
      );
      assert.equal(res.body.attempts, 1);
      assert.equal(first.claimedBy, 'worker-1');
      assert.equal(first.attempts, 1);
      assert.ok(first.claimedAt);
      assert.equal(second.claimedBy, null);
    });

    it('should 204 when no validation is waiting', async () => {
      await submit({});
      await claim();

      const res = await claim({ worker: 'worker-2' }, 204);
      assert.equal(res.rawPayload.length, 0);
    });

    it('should not hand out validations that never go to a validator', async () => {
      await submit({ playerSteamID: user.steamID + 1n });
      await submit({ zoneHash: 'F'.repeat(40) });

      await claim({}, 204);
    });

    it('should only hand out validations of the platform and builds of the worker', async () => {
      await submit({ platform: ValidationFile.ValidationPlatform.LINUX_X64 });
      await submit({ buildID: 'D'.repeat(40) });

      await claim({ builds: ['E'.repeat(40)] }, 204);
      const res = await claim({ builds: ['E'.repeat(40), 'D'.repeat(40)] });
      assert.equal(res.body.buildID, 'D'.repeat(40));

      const linux = await claim({
        worker: 'worker-2',
        platform: ValidationFile.ValidationPlatform.LINUX_X64
      });
      assert.equal(
        linux.body.platform,
        ValidationFile.ValidationPlatform.LINUX_X64
      );
    });

    it('should hand a validation to another worker once its claim has timed out', async () => {
      await submit({});
      const { body: job } = await claim();
      await prisma.runValidation.update({
        where: { id: job.id },
        data: {
          claimedAt: new Date(
            Date.now() - config.get('runValidation.claimTimeout') * 1000 - 1000
          )
        }
      });

      const res = await claim({ worker: 'worker-2' });

      assert.equal(res.body.id, job.id);
      assert.equal(res.body.attempts, 2);
      // The first worker has lost it
      await verdict(job.id, {}, 409);
      await verdict(job.id, { worker: 'worker-2' });
    });

    it('should give up on a validation whose last attempt timed out', async () => {
      await submit({});
      const { body: job } = await claim();
      await prisma.runValidation.update({
        where: { id: job.id },
        data: {
          attempts: config.get('runValidation.maxAttempts'),
          claimedAt: new Date(0)
        }
      });

      await claim({}, 204);

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.ERROR);
      assert.equal(validation.code, 'worker_timeout');
    });

    it('should not support a validation whose map version lost its files', async () => {
      await submit({});
      const version = map.currentVersion;
      await prisma.mapVersion.update({
        where: { id: version.id },
        data: { bspDownloadId: null }
      });

      try {
        await claim({}, 204);
      } finally {
        await prisma.mapVersion.update({
          where: { id: version.id },
          data: { bspDownloadId: version.bspDownloadId }
        });
      }

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.UNSUPPORTED);
      assert.equal(validation.code, 'map_version');
    });

    it('should 401 without the worker key', async () => {
      await req.post({
        url: 'run-validation/jobs/claim',
        status: 401,
        body: { worker: 'worker-1', platform: 1 }
      });
      await req.post({
        url: 'run-validation/jobs/claim',
        status: 401,
        headers: { 'x-validation-worker-key': workerKey + '0' },
        body: { worker: 'worker-1', platform: 1 }
      });
    });

    it('should 401 for a user without the worker key', async () => {
      await req.post({
        url: 'run-validation/jobs/claim',
        status: 401,
        token,
        body: { worker: 'worker-1', platform: 1 }
      });
    });

    it('should 503 when no worker key is set', async () => {
      config.set('runValidation.workerKey', '');
      try {
        await claim({}, 503);
      } finally {
        config.set('runValidation.workerKey', workerKey);
      }
    });

    it('should 400 without a worker name', async () => {
      await req.post({
        url: 'run-validation/jobs/claim',
        status: 400,
        headers,
        body: { platform: 1 }
      });
    });
  });

  describe('run-validation/jobs/:validationID/file', () => {
    it('should give the validation file to the worker that holds the validation', async () => {
      const { tester } = await submit({});
      const { body: job } = await claim();

      const res = await req.get({
        url: `run-validation/jobs/${job.id}/file`,
        status: 200,
        headers,
        query: { worker: 'worker-1' },
        contentType: 'octet-stream'
      });

      assert.ok(tester.validationFile.equals(res.rawPayload));
    });

    it('should 409 for a worker that does not hold the validation', async () => {
      await submit({});
      const { body: job } = await claim();

      await req.get({
        url: `run-validation/jobs/${job.id}/file`,
        status: 409,
        headers,
        query: { worker: 'worker-2' }
      });
    });

    it('should 404 for a validation that does not exist', async () => {
      await req.get({
        url: 'run-validation/jobs/123456/file',
        status: 404,
        headers,
        query: { worker: 'worker-1' }
      });
    });

    it('should 401 without the worker key', async () => {
      await req.get({
        url: 'run-validation/jobs/1/file',
        status: 401,
        query: { worker: 'worker-1' }
      });
    });
  });

  describe('run-validation/jobs/:validationID/verdict', () => {
    for (const [name, status] of [
      [RunValidatorVerdict.VALID, RunValidationStatus.VALID],
      [RunValidatorVerdict.INVALID, RunValidationStatus.INVALID],
      [RunValidatorVerdict.REFUSED, RunValidationStatus.REFUSED],
      [RunValidatorVerdict.UNSUPPORTED, RunValidationStatus.UNSUPPORTED]
    ] as const)
      it(`should record a verdict of ${name}`, async () => {
        await submit({});
        const { body: job } = await claim();

        await verdict(job.id, { verdict: name, code: 'some_code' });

        const validation = await prisma.runValidation.findFirst();
        assert.equal(validation.status, status);
        assert.equal(validation.code, 'some_code');
        assert.equal(validation.reason, 'the run finished as recorded');
        assert.equal(validation.ticksSimulated, 4200);
        assert.equal(validation.playSeconds, 1.5);
        assert.equal(validation.validatorBuild, 'C'.repeat(40));
        assert.ok(validation.validatedAt);

        // Shadow mode: no verdict has any effect on the run
        assert.equal(await prisma.leaderboardRun.count(), 1);
        assert.equal(await prisma.pastRun.count(), 1);
        assert.equal(await prisma.report.count(), 0);
      });

    it('should let a validation be tried again after an error verdict, until it is out of attempts', async () => {
      await submit({});
      const maxAttempts = config.get('runValidation.maxAttempts');

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const { body: job } = await claim();
        assert.equal(job.attempts, attempt);

        await verdict(job.id, {
          verdict: RunValidatorVerdict.ERROR,
          code: 'crashed'
        });

        const validation = await prisma.runValidation.findFirst();
        if (attempt < maxAttempts) {
          assert.equal(validation.status, RunValidationStatus.PENDING);
          assert.equal(validation.claimedBy, null);
          assert.equal(validation.validatedAt, null);
        } else {
          assert.equal(validation.status, RunValidationStatus.ERROR);
          assert.equal(validation.code, 'crashed');
        }
      }

      await claim({}, 204);
    });

    it('should 409 for a second verdict', async () => {
      await submit({});
      const { body: job } = await claim();
      await verdict(job.id);

      await verdict(job.id, { verdict: RunValidatorVerdict.INVALID }, 409);

      const validation = await prisma.runValidation.findFirst();
      assert.equal(validation.status, RunValidationStatus.VALID);
    });

    it('should 409 for a worker that does not hold the validation', async () => {
      await submit({});
      const { body: job } = await claim();

      await verdict(job.id, { worker: 'worker-2' }, 409);
    });

    it('should 409 for a validation that no worker holds', async () => {
      await submit({});
      const validation = await prisma.runValidation.findFirst();

      await verdict(Number(validation.id), {}, 409);
    });

    it('should 404 for a validation that does not exist', async () => {
      await verdict(123456, {}, 404);
    });

    it('should 400 for an unknown verdict', async () => {
      await submit({});
      const { body: job } = await claim();

      await verdict(job.id, { verdict: 'fine' }, 400);
    });

    it('should 401 without the worker key', async () => {
      await req.post({
        url: 'run-validation/jobs/1/verdict',
        status: 401,
        body: {}
      });
    });
  });

  describe('review mode', () => {
    let modToken: string;

    const fail = async (body?: object) => {
      await submit({});
      const { body: job } = await claim();
      await verdict(job.id, {
        verdict: RunValidatorVerdict.INVALID,
        code: 'position_mismatch',
        reason: 'the player is elsewhere at tick 311',
        ...body
      });
      return job.id as number;
    };

    const update = (reportID: number, body: object, status = 204) =>
      req.patch({
        url: `admin/reports/${reportID}`,
        status,
        token: modToken,
        body: { resolved: true, resolutionMessage: 'looked into it', ...body }
      });

    beforeEach(async () => {
      config.set('runValidation.mode', RunValidationMode.REVIEW);
      modToken = await db.loginNewUser({ data: { roles: Role.MODERATOR } });
    });

    it('should report a run that a validator found invalid, and leave the run be', async () => {
      const validationID = await fail();

      const [report, ...others] = await prisma.report.findMany();
      assert.equal(others.length, 0);
      assert.equal(report.type, ReportType.RUN_VALIDATION_REPORT);
      assert.equal(Number(report.data), validationID);
      assert.equal(report.category, ReportCategory.OTHER);
      assert.equal(report.submitterID, null);
      assert.equal(report.resolved, false);
      assert.equal(
        report.message,
        'Run validation invalid (position_mismatch): the player is elsewhere at tick 311'
      );

      assert.equal(await prisma.leaderboardRun.count(), 1);
      assert.equal(await prisma.pastRun.count(), 1);
    });

    it('should report a validation file that is refused when the run is submitted', async () => {
      await submit({ playerSteamID: user.steamID + 1n });

      const report = await prisma.report.findFirst();
      const validation = await prisma.runValidation.findFirst();
      assert.equal(report.data, validation.id);
      assert.match(report.message, /^Run validation refused \(run_mismatch\)/);
      assert.equal(await prisma.leaderboardRun.count(), 1);
    });

    it('should report a run that a validator refused', async () => {
      await fail({ verdict: RunValidatorVerdict.REFUSED });

      assert.equal(await prisma.report.count(), 1);
    });

    for (const name of [
      RunValidatorVerdict.VALID,
      RunValidatorVerdict.UNSUPPORTED,
      RunValidatorVerdict.ERROR
    ])
      it(`should not report a run for a verdict of ${name}`, async () => {
        await fail({ verdict: name });

        assert.equal(await prisma.report.count(), 0);
      });

    it('should not report a validation file that is not supported', async () => {
      await submit({ zoneHash: 'F'.repeat(40) });

      assert.equal(await prisma.report.count(), 0);
    });

    it('should cut the message of a report down to what a report takes', async () => {
      await fail({ reason: 'x'.repeat(1000) });

      const report = await prisma.report.findFirst();
      assert.equal(report.message.length, 500);
    });

    it('should keep one open report for a track of a player, on the last run that failed', async () => {
      await fail();
      const first = await prisma.report.findFirst();

      const second = await fail({ code: 'time_mismatch' });

      const [report, ...others] = await prisma.report.findMany();
      assert.equal(others.length, 0);
      assert.equal(report.id, first.id);
      assert.equal(Number(report.data), second);
      assert.match(report.message, /time_mismatch/);
    });

    it('should open a report of its own for another track', async () => {
      await fail();
      await submit({}, { gamemode: Gamemode.BHOP });
      const { body: job } = await claim();
      await verdict(job.id, { verdict: RunValidatorVerdict.INVALID });

      assert.equal(await prisma.report.count(), 2);
    });

    it('should open a new report once the last one is resolved', async () => {
      await fail();
      const first = await prisma.report.findFirst();
      await update(first.id, {
        runValidationReview: RunValidationReview.DESYNC
      });

      await fail();

      assert.equal(await prisma.report.count(), 2);
      assert.equal(
        await prisma.report.count({ where: { resolved: false } }),
        1
      );
    });

    it('should close the report once a later run of the track is valid', async () => {
      await fail();
      await fail({ verdict: RunValidatorVerdict.VALID });

      const report = await prisma.report.findFirst();
      assert.equal(report.resolved, true);
      assert.equal(report.resolverID, null);
      assert.match(report.resolutionMessage, /later run/);
    });

    it('should not report a run that a valid run has beaten since', async () => {
      await submit({});
      await submit({});
      const { body: older } = await claim();
      const { body: newer } = await claim({ worker: 'worker-2' });

      await verdict(newer.id, { worker: 'worker-2' });
      await verdict(older.id, { verdict: RunValidatorVerdict.INVALID });

      assert.equal(await prisma.report.count(), 0);
    });

    it('should leave the report on the later run when verdicts come out of order', async () => {
      await submit({});
      await submit({});
      const { body: older } = await claim();
      const { body: newer } = await claim({ worker: 'worker-2' });

      await verdict(newer.id, {
        worker: 'worker-2',
        verdict: RunValidatorVerdict.INVALID
      });
      await verdict(older.id, { verdict: RunValidatorVerdict.INVALID });

      const [report, ...others] = await prisma.report.findMany();
      assert.equal(others.length, 0);
      assert.equal(Number(report.data), newer.id);
    });

    it('should 400 for a user that files a run validation report', async () => {
      await req.post({
        url: 'reports',
        status: 400,
        token: await db.loginNewUser(),
        body: {
          data: 1,
          type: ReportType.RUN_VALIDATION_REPORT,
          category: ReportCategory.OTHER,
          message: 'this run looks cheated'
        }
      });
    });

    describe('admin/reports', () => {
      it('should give the validation of a report with the target expand', async () => {
        const validationID = await fail();

        const res = await req.get({
          url: 'admin/reports',
          status: 200,
          query: { expand: 'target', resolved: false },
          token: modToken,
          validatePaged: { type: ReportDto, count: 1 }
        });

        const validation = res.body.data[0].targetRunValidation;
        assert.equal(validation.id, validationID);
        assert.equal(validation.status, RunValidationStatus.INVALID);
        assert.equal(validation.code, 'position_mismatch');
        assert.equal(validation.user.id, user.id);
        assert.equal(validation.map.name, map.name);
        assert.equal(validation.review, null);
        assert.ok(
          validation.replayDownloadURL.endsWith(runPath(validation.replayHash))
        );
      });
    });

    describe('admin/reports/{reportID}', () => {
      it('should record that the run was a desync and keep the run', async () => {
        await fail();
        const report = await prisma.report.findFirst();

        await update(report.id, {
          runValidationReview: RunValidationReview.DESYNC
        });

        const validation = await prisma.runValidation.findFirst();
        assert.equal(validation.review, RunValidationReview.DESYNC);
        assert.equal(await prisma.leaderboardRun.count(), 1);
        const updated = await prisma.report.findFirst();
        assert.equal(updated.resolved, true);
      });

      it('should remove a run that was cheated from the leaderboards', async () => {
        await submit(
          {},
          { gamemode: Gamemode.BHOP, style: Style.BHOP_HALF_SIDEWAYS }
        );
        const { body: job } = await claim();
        await verdict(job.id, { verdict: RunValidatorVerdict.INVALID });
        const runs = await prisma.leaderboardRun.findMany();
        assert.ok(runs.length > 1);
        const report = await prisma.report.findFirst();

        await update(report.id, {
          runValidationReview: RunValidationReview.CHEATED
        });

        const validation = await prisma.runValidation.findFirst();
        assert.equal(validation.review, RunValidationReview.CHEATED);
        assert.equal(await prisma.leaderboardRun.count(), 0);
        assert.equal(
          await fileStore.exists(runPath(runs[0].replayHash)),
          false
        );
        assert.ok(
          await fileStore.exists(runValidationPath(validation.fileHash))
        );
      });

      it('should keep a run that has beaten the cheated one', async () => {
        await fail();
        const report = await prisma.report.findFirst();
        await submit();

        await update(report.id, {
          runValidationReview: RunValidationReview.CHEATED
        });

        assert.equal(await prisma.leaderboardRun.count(), 1);
      });

      it('should take the review back when the report is reopened', async () => {
        await fail();
        const report = await prisma.report.findFirst();
        await update(report.id, {
          runValidationReview: RunValidationReview.DESYNC
        });

        await update(report.id, { resolved: false });

        const validation = await prisma.runValidation.findFirst();
        assert.equal(validation.review, null);
      });

      it('should 400 when resolving the report without a review', async () => {
        await fail();
        const report = await prisma.report.findFirst();

        await update(report.id, {}, 400);
      });

      it('should 400 for a review without resolving the report', async () => {
        await fail();
        const report = await prisma.report.findFirst();

        await update(
          report.id,
          { resolved: false, runValidationReview: RunValidationReview.DESYNC },
          400
        );
      });

      it('should 400 for a review on a report of another type', async () => {
        const report = await prisma.report.create({
          data: {
            data: map.id,
            type: ReportType.MAP_REPORT,
            category: ReportCategory.OTHER,
            message: 'report message'
          }
        });

        await update(
          report.id,
          { runValidationReview: RunValidationReview.CHEATED },
          400
        );
      });
    });

    describe('admin/run-validations/{validationID}/file', () => {
      it('should give the validation file to a moderator', async () => {
        const { tester } = await submit({});
        const validation = await prisma.runValidation.findFirst();

        const res = await req.get({
          url: `admin/run-validations/${validation.id}/file`,
          status: 200,
          token: modToken,
          contentType: 'octet-stream'
        });

        assert.ok(tester.validationFile.equals(res.rawPayload));
      });

      it('should 404 for a validation that does not exist', async () => {
        await req.get({
          url: 'admin/run-validations/123456/file',
          status: 404,
          token: modToken
        });
      });

      it('should 403 for a user that is no moderator', async () => {
        await submit({});
        const validation = await prisma.runValidation.findFirst();

        await req.get({
          url: `admin/run-validations/${validation.id}/file`,
          status: 403,
          token: await db.loginNewUser()
        });
      });
    });

    describe('admin/runs/{runID}/validation-file', () => {
      it('should give the validation file of a run to a moderator', async () => {
        const { tester } = await submit({});
        const run = await prisma.pastRun.findFirst();

        const res = await req.get({
          url: `admin/runs/${run.id}/validation-file`,
          status: 200,
          token: modToken,
          contentType: 'octet-stream'
        });

        assert.ok(tester.validationFile.equals(res.rawPayload));
      });

      it('should 404 for a run that came without a validation file', async () => {
        await submit();
        const run = await prisma.pastRun.findFirst();

        await req.get({
          url: `admin/runs/${run.id}/validation-file`,
          status: 404,
          token: modToken
        });
      });

      it('should 404 for a run that does not exist', async () => {
        await req.get({
          url: 'admin/runs/123456/validation-file',
          status: 404,
          token: modToken
        });
      });

      it('should 403 for a user that is no moderator', async () => {
        await submit({});
        const run = await prisma.pastRun.findFirst();

        await req.get({
          url: `admin/runs/${run.id}/validation-file`,
          status: 403,
          token: await db.loginNewUser()
        });
      });
    });
  });

  describe('admin/run-validations', () => {
    it('should list validations to admins, filtered by status', async () => {
      const adminToken = await db.loginNewUser({
        data: { roles: Role.ADMIN }
      });
      await submit({});
      await submit({ playerSteamID: user.steamID + 1n });

      const all = await req.get({
        url: 'admin/run-validations',
        status: 200,
        token: adminToken,
        validatePaged: { type: RunValidationDto, count: 2 }
      });
      assert.equal(all.body.data[0].status, RunValidationStatus.REFUSED);

      const refused = await req.get({
        url: 'admin/run-validations',
        status: 200,
        token: adminToken,
        query: { status: RunValidationStatus.REFUSED },
        validatePaged: { type: RunValidationDto, count: 1 }
      });
      assert.equal(refused.body.data[0].code, 'run_mismatch');
    });

    it('should 403 for a user that is no admin', async () => {
      const userToken = await db.loginNewUser();

      await req.get({
        url: 'admin/run-validations',
        status: 403,
        token: userToken
      });
    });
  });
});
