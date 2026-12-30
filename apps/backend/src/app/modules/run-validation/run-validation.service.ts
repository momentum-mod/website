import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MapVersion, Prisma, RunValidation } from '@momentum/db';
import {
  bspPath,
  MAX_REPORT_MESSAGE_LENGTH,
  ReportCategory,
  ReportType,
  RunValidationMode,
  RunValidationStatus,
  RunValidatorVerdict,
  RunValidatorVerdictStatus,
  runValidationPath
} from '@momentum/constants';
import { ReplayHeader } from '@momentum/formats/replay';
import { EXTENDED_PRISMA_SERVICE } from '../database/db.constants';
import { ExtendedPrismaService } from '../database/prisma.extension';
import { FileStoreService } from '../filestore/file-store.service';
import { RunFileStoreService } from '../filestore/run-file-store.service';
import { ReportDiscordNotifications } from '../reports/report-discord-notifications.service';
import {
  ClaimRunValidationJobDto,
  DtoFactory,
  PagedResponseDto,
  RunValidationDto,
  RunValidationJobDto,
  RunValidationsGetAllQueryDto,
  RunValidationVerdictDto
} from '../../dto';
import { ProcessedRun } from '../session/run/run-session.interface';
import { checkValidationFile } from './run-validation-file';

// Times a worker tries for a validation before it's told there are none, when
// other workers keep taking the one it found
const CLAIM_TRIES = 5;

@Injectable()
export class RunValidationService {
  private readonly logger = new Logger('Run Validation');

  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService,
    private readonly fileStore: RunFileStoreService,
    private readonly config: ConfigService,
    private readonly discordNotifications: ReportDiscordNotifications
  ) {}

  /**
   * Store the validation file that came with a run and leave it for a worker
   * to validate. The file is checked against the replay first, and one that
   * can't be of the same run is never handed to a worker.
   *
   * @param pastRunIDs - The runs the upload made, one for each style it was a
   * personal best in
   */
  async createForRun(args: {
    file: Buffer;
    run: ProcessedRun;
    replayHeader: ReplayHeader;
    replayHash: string;
    mapVersion: MapVersion;
    pastRunIDs: bigint[];
  }): Promise<void> {
    const { file, run, replayHeader, replayHash, mapVersion, pastRunIDs } =
      args;
    const mode = this.config.getOrThrow('runValidation.mode');
    if (mode === RunValidationMode.OFF || pastRunIDs.length === 0) return;

    const { header, status, code, reason } = checkValidationFile(
      file,
      replayHeader,
      mapVersion.zoneHash
    );

    const fileHash = FileStoreService.getHashForBuffer(file);
    await this.fileStore.storeFile(file, runValidationPath(fileHash));

    const validation = await this.db.runValidation.create({
      data: {
        userID: run.userID,
        mapID: run.mapID,
        mapVersionID:
          code === 'zone_version' || !header ? undefined : mapVersion.id,
        gamemode: run.gamemode,
        trackType: run.trackType,
        trackNum: run.trackNum,
        style: run.style,
        time: run.time,
        status,
        code,
        reason,
        fileHash,
        replayHash,
        gameVersion: header?.gameVersion ?? '',
        buildID: header?.buildID ?? '',
        platform: header?.platform ?? 0,
        // Unsigned in the file, and a file of a run doesn't get near the limit
        tickCount: Math.min(header?.tickCount ?? 0, 0x7fffffff),
        pastRuns: { connect: pastRunIDs.map((id) => ({ id })) }
      }
    });

    await this.review(validation);
  }

  /**
   * Hand the oldest validation that is waiting to a worker. The worker has
   * `runValidation.claimTimeout` seconds to give its verdict, after which
   * another worker may be handed the validation.
   */
  async claimJob({
    worker,
    platform,
    builds
  }: ClaimRunValidationJobDto): Promise<RunValidationJobDto | null> {
    const maxAttempts = this.config.getOrThrow('runValidation.maxAttempts');
    const expired = new Date(
      Date.now() - this.config.getOrThrow('runValidation.claimTimeout') * 1000
    );
    const unclaimed: Prisma.RunValidationWhereInput = {
      status: RunValidationStatus.PENDING,
      OR: [{ claimedAt: null }, { claimedAt: { lt: expired } }]
    };

    await this.db.runValidation.updateMany({
      where: { ...unclaimed, attempts: { gte: maxAttempts } },
      data: {
        status: RunValidationStatus.ERROR,
        code: 'worker_timeout',
        reason: 'No worker gave a verdict in time'
      }
    });

    for (let tries = 0; tries < CLAIM_TRIES; tries++) {
      const next = await this.db.runValidation.findFirst({
        where: {
          ...unclaimed,
          platform,
          buildID: builds ? { in: builds } : undefined
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { mmap: true, mapVersion: true }
      });

      if (!next) return null;

      // The version or its files were deleted since the run was submitted
      if (
        !next.mapVersion?.bspDownloadId ||
        !next.mapVersion.bspHash ||
        !next.mapVersion.zones
      ) {
        await this.db.runValidation.updateMany({
          where: { id: next.id, attempts: next.attempts, ...unclaimed },
          data: {
            status: RunValidationStatus.UNSUPPORTED,
            code: 'map_version',
            reason: 'The map version of the run no longer exists'
          }
        });
        continue;
      }

      // Matching on attempts makes this fail if another worker was handed the
      // validation since it was read
      const { count } = await this.db.runValidation.updateMany({
        where: { id: next.id, attempts: next.attempts, ...unclaimed },
        data: {
          claimedBy: worker,
          claimedAt: new Date(),
          attempts: { increment: 1 }
        }
      });

      if (count === 0) continue;

      const cdnUrl = this.config.getOrThrow('url.cdn');
      return DtoFactory(RunValidationJobDto, {
        id: next.id,
        fileHash: next.fileHash,
        mapName: next.mmap.name,
        bspHash: next.mapVersion.bspHash,
        bspDownloadURL: `${cdnUrl}/${bspPath(next.mapVersion.bspDownloadId)}`,
        zoneHash: next.mapVersion.zoneHash,
        zones: next.mapVersion.zones,
        gamemode: next.gamemode,
        trackType: next.trackType,
        trackNum: next.trackNum,
        style: next.style,
        time: next.time,
        tickCount: next.tickCount,
        gameVersion: next.gameVersion,
        buildID: next.buildID,
        platform: next.platform,
        attempts: next.attempts + 1
      });
    }

    return null;
  }

  /** The validation file of a validation that the worker holds. */
  async getJobFile(id: number, worker: string): Promise<Buffer> {
    const validation = await this.getClaimed(id, worker);

    const file = await this.fileStore.getFile(
      runValidationPath(validation.fileHash)
    );
    if (!file) throw new NotFoundException('Validation file not found');

    return Buffer.from(file);
  }

  /**
   * Record the verdict of the worker that holds a validation.
   *
   * An `error` verdict means the validator failed for reasons of its own and
   * says nothing about the run, so the validation goes back to waiting until
   * it's out of attempts.
   */
  async submitVerdict(id: number, dto: RunValidationVerdictDto): Promise<void> {
    const validation = await this.getClaimed(id, dto.worker);

    const retry =
      dto.verdict === RunValidatorVerdict.ERROR &&
      validation.attempts < this.config.getOrThrow('runValidation.maxAttempts');

    const { count } = await this.db.runValidation.updateMany({
      where: {
        id,
        status: RunValidationStatus.PENDING,
        claimedBy: dto.worker,
        attempts: validation.attempts
      },
      data: {
        status: retry
          ? RunValidationStatus.PENDING
          : RunValidatorVerdictStatus.get(dto.verdict),
        code: dto.code,
        reason: dto.reason,
        claimedBy: retry ? null : dto.worker,
        claimedAt: retry ? null : validation.claimedAt,
        validatedAt: retry ? null : new Date(),
        validatorBuild: dto.validatorBuild,
        validatorPlatform: dto.validatorPlatform,
        ticksSimulated: dto.ticksSimulated,
        playSeconds: dto.playSeconds
      }
    });

    if (count === 0)
      throw new ConflictException('Validation is held by another worker');

    if (!retry)
      await this.review(
        await this.db.runValidation.findUnique({ where: { id } })
      );
  }

  async getFile(id: number): Promise<Buffer> {
    const validation = await this.db.runValidation.findUnique({
      where: { id }
    });
    if (!validation) throw new NotFoundException('Validation not found');

    const file = await this.fileStore.getFile(
      runValidationPath(validation.fileHash)
    );
    if (!file) throw new NotFoundException('Validation file not found');

    return Buffer.from(file);
  }

  async getPastRunFile(pastRunID: number): Promise<Buffer> {
    const run = await this.db.pastRun.findUnique({
      where: { id: pastRunID },
      select: { validationID: true }
    });
    if (!run) throw new NotFoundException('Run not found');
    if (run.validationID === null)
      throw new NotFoundException('Run has no validation file');

    return this.getFile(Number(run.validationID));
  }

  async getAll(
    query: RunValidationsGetAllQueryDto
  ): Promise<PagedResponseDto<RunValidationDto>> {
    const dbResponse = await this.db.runValidation.findManyAndCount({
      where: {
        status: query.status,
        userID: query.userID,
        mapID: query.mapID
      },
      orderBy: { id: 'desc' },
      skip: query.skip,
      take: query.take
    });

    return new PagedResponseDto(RunValidationDto, dbResponse);
  }

  /**
   * Keeps at most one open report per player and track, on the latest run that
   * failed. Must not throw: the run or verdict it follows is already stored.
   */
  private async review(validation: RunValidation): Promise<void> {
    if (
      this.config.getOrThrow('runValidation.mode') !== RunValidationMode.REVIEW
    )
      return;

    const failed =
      validation.status === RunValidationStatus.INVALID ||
      validation.status === RunValidationStatus.REFUSED;
    if (!failed && validation.status !== RunValidationStatus.VALID) return;

    try {
      const others = await this.db.runValidation.findMany({
        where: {
          userID: validation.userID,
          mapID: validation.mapID,
          gamemode: validation.gamemode,
          trackType: validation.trackType,
          trackNum: validation.trackNum,
          style: validation.style,
          id: { not: validation.id }
        },
        select: { id: true, status: true }
      });
      const openOn = (validations: typeof others): Prisma.ReportWhereInput => ({
        type: ReportType.RUN_VALIDATION_REPORT,
        resolved: false,
        data: { in: validations.map(({ id }) => id) }
      });

      if (!failed) {
        await this.db.report.updateMany({
          where: openOn(others.filter(({ id }) => id < validation.id)),
          data: {
            resolved: true,
            resolutionMessage:
              'Closed by the backend: a later run of the track by the player was valid'
          }
        });
        return;
      }

      // Verdicts can come out of order
      const beaten = others.some(
        ({ id, status }) =>
          id > validation.id && status === RunValidationStatus.VALID
      );
      if (beaten) return;

      const verdict =
        validation.status === RunValidationStatus.INVALID
          ? 'invalid'
          : 'refused';
      const message =
        `Run validation ${verdict} (${validation.code ?? 'no code'}): ${validation.reason ?? ''}`.slice(
          0,
          MAX_REPORT_MESSAGE_LENGTH
        );

      const existing = await this.db.report.findFirst({
        where: openOn(others)
      });
      if (existing) {
        if (existing.data < validation.id)
          await this.db.report.update({
            where: { id: existing.id },
            data: { data: validation.id, message }
          });
        return;
      }

      const report = await this.db.report.create({
        data: {
          type: ReportType.RUN_VALIDATION_REPORT,
          data: validation.id,
          category: ReportCategory.OTHER,
          message
        }
      });

      void this.discordNotifications.sendReportNotification(report);
    } catch (error) {
      this.logger.error(`Failed to review validation ${validation.id}`, error);
    }
  }

  private async getClaimed(id: number, worker: string) {
    const validation = await this.db.runValidation.findUnique({
      where: { id }
    });

    if (!validation) throw new NotFoundException('Validation not found');

    if (
      validation.status !== RunValidationStatus.PENDING ||
      validation.claimedBy !== worker
    )
      throw new ConflictException('Validation is not held by this worker');

    return validation;
  }
}
