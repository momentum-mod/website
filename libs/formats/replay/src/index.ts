import { double, int32, TrackType, uint64, uint8 } from '@momentum/constants';
import { magic } from '@momentum/util-fn';

export const REPLAY_MAGIC: int32 = magic('MMTV');
export const REPLAY_VERSION: int32 = 3;
export const REPLAY_HEADER_SIZE: int32 = 199;
export const REPLAY_SPLITS_OFFSET: int32 = REPLAY_HEADER_SIZE + 4;

export * as Reader from './replay-reader';
export * as Writer from './replay-writer';
export * as Stubs from './replay.stub';

/**
 * ReplayHeader struct in C++ (ReplayHeader_V3)
 * 199 bytes total, packed on byte boundaries with #pragma pack(1). The game
 * static_asserts the size and the tickInterval/runTime/style offsets, so keep
 * this in sync with those.
 * @see momtv.h, mom_timer_defs.h (licensee-only)
 */
// prettier-ignore
export interface ReplayHeader {
  //                         Size  Offset  Description
  magic: int32;           // 4     0
  formatVersion: int32;   // 4     4
  timestamp: number;      // 8     8       Unix time (ms) written when the replay file is created
  mapName: string;        // 64    16
  mapHash: string;        // 41    80
  gamemode: uint8;        // 1     121
  compression: uint8;     // 1     122
  tickInterval: double;   // 8     123     Exact, e.g. 0.01 (float32 before v3)
  playerSteamID: uint64;  // 8     131
  playerName: string;     // 32    139
  trackType: TrackType;   // 1     171
  trackNum: uint8;        // 1     172
  runTime: double;        // 8     173
  // frameCount: int32;      // 4     181
  // keyFrameCount: int32;   // 4     185
  // baselineCount: int32;   // 4     189
  // classCount: uint8;      // 1     193
  // tempEntClassCount: uint8;// 1    194
  // sampleCount: uint8;     // 1     195
  // propBits: uint8;        // 1     196
  // tempEntClassBits: uint8;// 1     197
  style: uint8;           // 1     198
}
