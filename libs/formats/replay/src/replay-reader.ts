import {
  REPLAY_HEADER_SIZE,
  REPLAY_HEADER_SIZE_V2,
  ReplayHeader
} from './index';
import { RunSplits } from '@momentum/constants';

/**
 * Parse a MomentumTV replay (.mtv) header.
 * @throws {ReplayReadError}
 */
export function readHeader(buffer: Readonly<Buffer>): ReplayHeader {
  try {
    const formatVersion = buffer.readInt32LE(4);
    return {
      magic: buffer.readUInt32LE(0),
      formatVersion,
      timestamp: Number(buffer.readBigInt64LE(8)),
      mapName: readNullTerminatedString(buffer, 16),
      mapHash: readNullTerminatedString(buffer, 80),
      gamemode: buffer.readUInt8(121),
      compression: buffer.readUInt8(122),
      tickInterval: buffer.readFloatLE(123),
      playerSteamID: buffer.readBigUInt64LE(127),
      playerName: readNullTerminatedString(buffer, 135),
      trackType: buffer.readUInt8(167),
      trackNum: buffer.readUInt8(168),
      runTime: buffer.readDoubleLE(169),
      // frameCount: buffer.readInt32LE(177),
      // keyFrameCount: buffer.readInt32LE(181),
      // baselineCount: buffer.readInt32LE(185),
      // classCount: buffer.readUint8(189),
      // tempEntClassCount: buffer.readUint8(190),
      // sampleCount: buffer.readUint8(191),
      // propBits: buffer.readUint8(192),
      // tempEntClassBits: buffer.readUint8(193),
      style: buffer.readUInt8(194),
      mapResetFrames:
        formatVersion >= 3
          ? Array.from(
              { length: buffer.readUInt16LE(REPLAY_HEADER_SIZE_V2) },
              (_, i) => buffer.readInt32LE(REPLAY_HEADER_SIZE + i * 4)
            )
          : []
    };
  } catch (error) {
    throw new ReplayReadError(error.code, error.message);
  }
}

/**
 * Offset of the RunSplits section, which starts with its int32 size. It
 * depends on the header that the buffer holds.
 */
export function getRunSplitsOffset(buffer: Readonly<Buffer>): number {
  if (buffer.readInt32LE(4) < 3) return REPLAY_HEADER_SIZE_V2;

  const mapResetCount = buffer.readUInt16LE(REPLAY_HEADER_SIZE_V2);
  return REPLAY_HEADER_SIZE + mapResetCount * 4;
}

/**
 * Parse the JSON RunSplits section of a MomentumTV replay (.mtv).
 * @throws {ReplayReadError}
 */
export function readRunSplits(buffer: Readonly<Buffer>): RunSplits.Splits {
  let length: number, splits: string, lastChar: number;
  try {
    const offset = getRunSplitsOffset(buffer) + 4;
    length = buffer.readInt32LE(offset - 4) - 1;
    splits = buffer.toString('utf8', offset, offset + length);
    lastChar = buffer.readUInt8(offset + length);
  } catch (error) {
    throw new ReplayReadError(error.code, error.message);
  }

  if (splits.length !== length || splits.at(-1) !== '}' || lastChar !== 0x00) {
    throw new ReplayReadError('Bad splits');
  }

  return JSON.parse(splits);
}

export class ReplayReadError extends Error {
  /** Node error code https://nodejs.org/api/errors.html#nodejs-error-codes */
  code: string;

  constructor(message: string, code?: string) {
    super();
    this.message = message;
    this.code = code;
    this.name = 'ReplayReadError';
  }
}

function readNullTerminatedString(
  buffer: Readonly<Buffer>,
  offset: number
): string {
  return buffer.toString('utf8', offset, buffer.indexOf(0x00, offset, 'utf8'));
}
