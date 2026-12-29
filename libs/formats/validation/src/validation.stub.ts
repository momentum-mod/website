import {
  VALIDATION_HEADER_SIZE,
  VALIDATION_MAGIC,
  VALIDATION_SECTION_ENTRY_SIZE,
  VALIDATION_VERSION,
  ValidationHeader,
  ValidationPlatform,
  ValidationSection
} from './index';
import { writeHeader, writeSections } from './validation-writer';
import { Gamemode, Style, TrackType } from '@momentum/constants';

/** Corresponds to ReplayHeaderStub of the replay format. */
export const ValidationHeaderStub: ValidationHeader = {
  magic: VALIDATION_MAGIC,
  formatVersion: VALIDATION_VERSION,
  headerSize: VALIDATION_HEADER_SIZE,
  timestamp: 1000000040000n,
  mapName: 'bhop_map',
  mapHash: 'A'.repeat(40),
  zoneHash: 'B'.repeat(40),
  gamemode: Gamemode.BHOP,
  style: Style.NORMAL,
  trackType: TrackType.MAIN,
  trackNum: 1,
  tickInterval: 0.00999999991324,
  playerSteamID: 1n,
  runTime: 40,
  gameVersion: '0.11.0',
  buildID: 'C'.repeat(40),
  platform: ValidationPlatform.WINDOWS_X64,
  startKind: 1,
  snapshotTick: 1000,
  tickCount: 4200,
  runStartTick: 200,
  finishTick: 4200,
  sectionCount: 1
};

/**
 * A file with the given header and one section of arbitrary bytes. The game's
 * validator would refuse it, but it is whole as far as the backend reads it.
 */
export function createValidationFile(
  header: Partial<ValidationHeader> = {}
): Buffer {
  const full = { ...ValidationHeaderStub, ...header, sectionCount: 1 };
  const data = Buffer.from('inputs');
  const section: ValidationSection = {
    tag: 'INPT',
    compression: 0,
    offset: full.headerSize + VALIDATION_SECTION_ENTRY_SIZE,
    storedSize: data.length,
    rawSize: data.length,
    crc32: 0
  };

  const buffer = Buffer.alloc(section.offset + data.length);
  writeHeader(full, buffer);
  writeSections([section], buffer, full.headerSize);
  data.copy(buffer, section.offset);
  return buffer;
}
