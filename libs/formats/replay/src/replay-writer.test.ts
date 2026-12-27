import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readHeader, readRunSplits } from './replay-reader';
import { writeHeader, writeRunSplits } from './replay-writer';
import { ReplayHeaderStub, RunSplitsStub } from './replay.stub';

describe('Replay Writer', () => {
  it('should write a header and run splits that read back the same', () => {
    const buffer = Buffer.alloc(4000);
    const header = { ...ReplayHeaderStub, mapResetFrames: [-200, 0, 3000] };
    writeHeader(header, buffer);
    writeRunSplits(RunSplitsStub, buffer);

    assert.deepEqual(readHeader(buffer), {
      ...header,
      tickInterval: Math.fround(header.tickInterval)
    });
    assert.deepEqual(readRunSplits(buffer), RunSplitsStub);
  });

  it('should write no map reset frames into a version 2 header', () => {
    const buffer = Buffer.alloc(4000);
    const header = { ...ReplayHeaderStub, formatVersion: 2 };
    writeHeader(header, buffer);
    writeRunSplits(RunSplitsStub, buffer);

    assert.deepEqual(readHeader(buffer).mapResetFrames, []);
    assert.deepEqual(readRunSplits(buffer), RunSplitsStub);
  });
});
