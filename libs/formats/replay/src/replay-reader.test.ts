import * as assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHeader, readRunSplits, ReplayReadError } from './replay-reader';
import { REPLAY_MAGIC, REPLAY_VERSION, ReplayHeader } from './index';
import { Gamemode, Style, TrackType } from '@momentum/constants';

describe('Replay Reader', () => {
  let buffer: Buffer;

  before(() => {
    // replay.mtv is a format v3 replay of a bhop_eazy main track run with 3
    // checkpoints, recorded on 03/12/2026 with exact (double) run timing
    const filePath = join(__dirname, '../test/replay.mtv');
    buffer = readFileSync(filePath);
  });

  describe('readHeader', () => {
    it('should correctly parse the replay header', () => {
      const expectedHeader: Partial<ReplayHeader> = {
        magic: REPLAY_MAGIC,
        formatVersion: REPLAY_VERSION,
        timestamp: 1796300459282,
        mapName: 'bhop_eazy',
        mapHash: '4DDEEA8CC0FA153026CACDCA55D3B857EF3FBAA7',
        gamemode: Gamemode.BHOP,
        compression: 1, // lzma
        playerSteamID: 76561198043926265n,
        playerName: 'Natanxp2',
        tickInterval: 0.01,
        trackType: TrackType.MAIN,
        trackNum: 1,
        style: Style.NORMAL,
        runTime: 40.015
      };

      const header = readHeader(buffer);
      assert.deepEqual(header, expectedHeader);
    });

    it('should throw ReplayReadError on invalid buffer', () => {
      const invalidBuffer = Buffer.alloc(10);
      assert.throws(() => readHeader(invalidBuffer), ReplayReadError);
    });
  });

  it('should parse run splits with exact times', () => {
    const splits = readRunSplits(buffer);
    const subsegments = splits.segments.flatMap(({ subsegments }) =>
      subsegments.map(({ minorNum, timeReached }) => ({
        minorNum,
        timeReached
      }))
    );

    assert.deepEqual(subsegments, [
      { minorNum: 1, timeReached: 0 },
      { minorNum: 2, timeReached: 9.675 },
      { minorNum: 3, timeReached: 16.435 },
      { minorNum: 4, timeReached: 28.915 }
    ]);
  });
});
