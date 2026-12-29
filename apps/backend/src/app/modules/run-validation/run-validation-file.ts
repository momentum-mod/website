import { RunValidationStatus } from '@momentum/constants';
import { ReplayHeader } from '@momentum/formats/replay';
import * as ValidationFile from '@momentum/formats/validation';

export interface CheckedValidationFile {
  /** Missing when the file was too malformed to read. */
  header?: ValidationFile.ValidationHeader;
  /** PENDING for a file that a validator should replay. */
  status: RunValidationStatus;
  code?: string;
  reason?: string;
}

/**
 * Checks that a validation file is whole and is of the run that the replay it
 * came with is of. Without this, a validation file of some other run could be
 * sent along with a replay.
 *
 * @param zoneHash - Hash of the zones of the map version the replay is of
 */
export function checkValidationFile(
  file: Buffer,
  replay: ReplayHeader,
  zoneHash: string | null
): CheckedValidationFile {
  let header: ValidationFile.ValidationHeader;
  try {
    header = ValidationFile.Reader.readHeader(file);
    if (header.magic !== ValidationFile.VALIDATION_MAGIC)
      return refused('file_malformed', 'header.magic != VALIDATION_MAGIC');

    if (header.formatVersion !== ValidationFile.VALIDATION_VERSION)
      return {
        header,
        status: RunValidationStatus.UNSUPPORTED,
        code: 'format_version',
        reason: `format version ${header.formatVersion} is not supported`
      };

    ValidationFile.Reader.readSections(file);
  } catch (error) {
    return refused('file_malformed', error.message);
  }

  const mismatch = (reason: string) => refused('run_mismatch', reason, header);

  if (header.finishTick === ValidationFile.VALIDATION_NO_FINISH_TICK)
    return mismatch('no run finished in the file');

  if (header.mapName !== replay.mapName)
    return mismatch('header.mapName != replay.mapName');

  if (header.mapHash.toUpperCase() !== replay.mapHash.toUpperCase())
    return mismatch('header.mapHash != replay.mapHash');

  if (header.gamemode !== replay.gamemode)
    return mismatch('header.gamemode != replay.gamemode');

  if (header.style !== replay.style)
    return mismatch('header.style != replay.style');

  if (header.trackType !== replay.trackType)
    return mismatch('header.trackType != replay.trackType');

  if (header.trackNum !== replay.trackNum)
    return mismatch('header.trackNum != replay.trackNum');

  if (header.playerSteamID !== replay.playerSteamID)
    return mismatch('header.playerSteamID != replay.playerSteamID');

  if (header.tickInterval !== replay.tickInterval)
    return mismatch('header.tickInterval != replay.tickInterval');

  // Both files take it from the same timer, so it's the same to the bit
  if (header.runTime !== replay.runTime)
    return mismatch('header.runTime != replay.runTime');

  if (!zoneHash || header.zoneHash.toUpperCase() !== zoneHash.toUpperCase())
    return {
      header,
      status: RunValidationStatus.UNSUPPORTED,
      code: 'zone_version',
      reason: "header.zoneHash != the map version's zoneHash"
    };

  return { header, status: RunValidationStatus.PENDING };
}

function refused(
  code: string,
  reason: string,
  header?: ValidationFile.ValidationHeader
): CheckedValidationFile {
  return { header, status: RunValidationStatus.REFUSED, code, reason };
}
