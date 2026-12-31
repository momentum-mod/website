import * as assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHeader, readRunSplits, ReplayReadError } from './replay-reader';
import { writeHeader } from './replay-writer';
import {
  REPLAY_HEADER_SIZE,
  REPLAY_HEADER_SIZE_V2,
  REPLAY_MAGIC,
  ReplayHeader
} from './index';
import { Gamemode, Style, TrackType } from '@momentum/constants';

describe('Replay Reader', () => {
  let buffer: Buffer;

  before(() => {
    // replay.mtv is a I did on bhop_eazy on a build from red feat/mom-0.10
    // on 30/03/2025
    const filePath = join(__dirname, '../test/replay.mtv');
    buffer = readFileSync(filePath);
  });

  describe('readHeader', () => {
    it('should correctly parse the replay header', () => {
      const expectedHeader: Partial<ReplayHeader> = {
        magic: REPLAY_MAGIC,
        formatVersion: 2,
        timestamp: 1743356618301,
        mapName: 'bhop_eazy',
        mapHash: '07320480E9245C2363D806BC4D1661F8034709B5',
        gamemode: Gamemode.BHOP,
        compression: 1, // lzma
        playerSteamID: 76561198039308694n,
        playerName: 'fingerprince',
        tickInterval: Math.fround(0.01),
        trackType: TrackType.MAIN,
        trackNum: 1,
        style: Style.BHOP_HALF_SIDEWAYS,
        runTime: 33.62499924842268,
        mapResetFrames: []
      };

      const header = readHeader(buffer);
      assert.deepEqual(header, expectedHeader);
    });

    it('should throw ReplayReadError on invalid buffer', () => {
      const invalidBuffer = Buffer.alloc(10);
      assert.throws(() => readHeader(invalidBuffer), ReplayReadError);
    });
  });

  it("shouldn't throw when parsing run splits", () => {
    const splits = readRunSplits(buffer);
    assert.equal(
      splits.segments.every(({ subsegments }) =>
        subsegments.every(({ minorNum }) => minorNum === 1)
      ),
      true
    );
  });

  describe('version 3', () => {
    const mapResetFrames = [-208, 37, 1500];
    let v3Buffer: Buffer;

    before(() => {
      // replay.mtv with a version 3 header in place of its own
      const header = {
        ...readHeader(buffer),
        formatVersion: 3,
        mapResetFrames
      };
      v3Buffer = Buffer.concat([
        buffer.subarray(0, REPLAY_HEADER_SIZE_V2),
        Buffer.alloc(
          REPLAY_HEADER_SIZE - REPLAY_HEADER_SIZE_V2 + mapResetFrames.length * 4
        ),
        buffer.subarray(REPLAY_HEADER_SIZE_V2)
      ]);
      writeHeader(header, v3Buffer);
    });

    it('should parse the map reset frames', () => {
      assert.deepEqual(readHeader(v3Buffer), {
        ...readHeader(buffer),
        formatVersion: 3,
        mapResetFrames
      });
    });

    it('should find the run splits after the map reset frames', () => {
      assert.deepEqual(readRunSplits(v3Buffer), readRunSplits(buffer));
    });

    it('should throw ReplayReadError if the map reset frames are cut off', () => {
      const cutBuffer = v3Buffer.subarray(0, REPLAY_HEADER_SIZE + 4);
      assert.throws(() => readHeader(cutBuffer), ReplayReadError);
    });
  });
});
