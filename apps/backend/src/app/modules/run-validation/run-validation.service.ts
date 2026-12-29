import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MapVersion } from '@momentum/db';
import { RunValidationMode, runValidationPath } from '@momentum/constants';
import { ReplayHeader } from '@momentum/formats/replay';
import { EXTENDED_PRISMA_SERVICE } from '../database/db.constants';
import { ExtendedPrismaService } from '../database/prisma.extension';
import { FileStoreService } from '../filestore/file-store.service';
import { RunFileStoreService } from '../filestore/run-file-store.service';
import { ProcessedRun } from '../session/run/run-session.interface';
import { checkValidationFile } from './run-validation-file';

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
}
