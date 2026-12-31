import {
  double,
  float,
  int32,
  TrackType,
  uint64,
  uint8
} from '@momentum/constants';
import { magic } from '@momentum/util-fn';

export const REPLAY_MAGIC: int32 = magic('MMTV');
export const REPLAY_VERSION: int32 = 3;
/** Oldest version that runs are still accepted in. */
export const REPLAY_MIN_VERSION: int32 = 2;
/** Size of the fixed part of the header. The map reset frames follow it. */
export const REPLAY_HEADER_SIZE: int32 = 197;
export const REPLAY_HEADER_SIZE_V2: int32 = 195;

export * as Reader from './replay-reader';
export * as Writer from './replay-writer';
export * as Stubs from './replay.stub';

/**
 * ReplayHeader struct in C++
 * 197 bytes total, packed on byte boundaries with #pragma pack(1), followed
 * by mapResetCount int32 frame numbers. Version 2 ends after style.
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
  tickInterval: float;    // 4     123
  playerSteamID: uint64;  // 8     127
  playerName: string;     // 32    135
  trackType: TrackType;   // 1     167
  trackNum: uint8;        // 1     168
  runTime: double;        // 8     169
  // frameCount: int32;      // 4     177
  // keyFrameCount: int32;   // 4     181
  // baselineCount: int32;   // 4     185
  // classCount: uint8;      // 1     189
  // tempEntClassCount: uint8;// 1    190
  // sampleCount: uint8;     // 1     191
  // propBits: uint8;        // 1     192
  // tempEntClassBits: uint8;// 1     193
  style: uint8;           // 1     194
  // mapResetCount: uint16;  // 2     195
  /**
   * First frame after each map reset. The reset the replay began from comes
   * first, at frame 0 or before it. Always empty in version 2.
   */
  mapResetFrames: int32[];
}
