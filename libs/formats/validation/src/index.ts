import {
  double,
  float,
  Gamemode,
  int32,
  int64,
  Style,
  TrackType,
  uint16,
  uint32,
  uint64,
  uint8
} from '@momentum/constants';
import { magic } from '@momentum/util-fn';

export const VALIDATION_MAGIC: uint32 = magic('MMVR');
export const VALIDATION_VERSION: uint16 = 1;
export const VALIDATION_HEADER_SIZE: uint16 = 263;
export const VALIDATION_SECTION_ENTRY_SIZE = 21;
/** finishTick of a file that no run finished in. */
export const VALIDATION_NO_FINISH_TICK: uint32 = 0xffffffff;

export enum ValidationPlatform {
  UNKNOWN = 0,
  WINDOWS_X64 = 1,
  LINUX_X64 = 2
}

export * as Reader from './validation-reader';
export * as Writer from './validation-writer';
export * as Stubs from './validation.stub';

/**
 * MomValidation::Header struct in C++
 * 263 bytes total, packed on byte boundaries with #pragma pack(1), followed
 * by sectionCount section entries at headerSize.
 * @see mom_validation_format.h (licensee-only)
 */
// prettier-ignore
export interface ValidationHeader {
  //                          Size  Offset  Description
  magic: uint32;           // 4     0
  formatVersion: uint16;   // 2     4
  headerSize: uint16;      // 2     6
  timestamp: int64;        // 8     8       Unix time (ms)
  mapName: string;         // 64    16
  mapHash: string;         // 41    80      SHA1 of the BSP
  zoneHash: string;        // 41    121     SHA1 of the zone file
  gamemode: Gamemode;      // 1     162
  style: Style;            // 1     163
  trackType: TrackType;    // 1     164
  trackNum: uint8;         // 1     165
  tickInterval: float;     // 4     166
  playerSteamID: uint64;   // 8     170
  runTime: double;         // 8     178
  gameVersion: string;     // 16    186
  buildID: string;         // 41    202     Commit the game was built from
  platform: ValidationPlatform; // 1 243
  startKind: uint8;        // 1     244
  snapshotTick: int32;     // 4     245
  tickCount: uint32;       // 4     249
  runStartTick: uint32;    // 4     253
  finishTick: uint32;      // 4     257
  sectionCount: uint16;    // 2     261
}

export interface ValidationSection {
  tag: string;
  compression: uint8;
  /** From the start of the file. */
  offset: uint32;
  storedSize: uint32;
  rawSize: uint32;
  crc32: uint32;
}
