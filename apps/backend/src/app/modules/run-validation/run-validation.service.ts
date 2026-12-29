import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MapVersion, Prisma } from '@momentum/db';
import {
  bspPath,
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
  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService,
    private readonly fileStore: RunFileStoreService,
    private readonly config: ConfigService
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

    await this.db.runValidation.create({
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
