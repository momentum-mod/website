import {
  REPLAY_HEADER_SIZE,
  REPLAY_HEADER_SIZE_V2,
  ReplayHeader
} from './index';
import { getRunSplitsOffset } from './replay-reader';
import { RunSplits } from '@momentum/constants';

/**
 * Write a MomentumTV replay (.mtv) header.
 * @throws {ReplayReadError}
 */
export function writeHeader(header: ReplayHeader, buffer: Buffer): void {
  try {
    buffer.writeUInt32LE(header.magic, 0);
    buffer.writeInt32LE(header.formatVersion, 4);
    buffer.writeBigInt64LE(BigInt(Math.floor(header.timestamp)), 8);
    buffer.write(header.mapName, 16, 80, 'utf8');
    buffer.write(header.mapHash, 80, 121, 'utf8');
    buffer.writeUInt8(header.gamemode, 121);
    buffer.writeUInt8(header.compression, 122);
    buffer.writeFloatLE(header.tickInterval, 123);
    buffer.writeBigUInt64LE(header.playerSteamID, 127);
    buffer.write(header.playerName, 135, 167, 'utf8');
    buffer.writeUInt8(header.trackType, 167);
    buffer.writeUInt8(header.trackNum, 168);
    buffer.writeDoubleLE(header.runTime, 169);
    buffer.writeUInt8(header.style, 194);
    if (header.formatVersion >= 3) {
      buffer.writeUInt16LE(header.mapResetFrames.length, REPLAY_HEADER_SIZE_V2);
      for (const [i, frame] of header.mapResetFrames.entries()) {
        buffer.writeInt32LE(frame, REPLAY_HEADER_SIZE + i * 4);
      }
    }
  } catch (error) {
    throw new ReplayWriteError(error.code, error.message);
  }
}

/**
 * Write the JSON RunSplits section of a MomentumTV replay (.mtv). The buffer
 * must already hold the header.
 * @throws {ReplayWriteError}
 */
export function writeRunSplits(splits: RunSplits.Splits, buffer: Buffer): void {
  try {
    const splitsStr = JSON.stringify(splits);
    const offset = getRunSplitsOffset(buffer) + 4;
    buffer.writeInt32LE(splitsStr.length + 1, offset - 4);
    buffer.write(splitsStr, offset, splitsStr.length, 'utf8');
    buffer.writeUInt8(0x00, offset + splitsStr.length);
  } catch (error) {
    throw new ReplayWriteError(error.code, error.message);
  }
}

export class ReplayWriteError extends Error {
  /** Node error code https://nodejs.org/api/errors.html#nodejs-error-codes */
  code: string;

  constructor(message: string, code?: string) {
    super();
    this.message = message;
    this.code = code;
    this.name = 'ReplayWriteError';
  }
}
