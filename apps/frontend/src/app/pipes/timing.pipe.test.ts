import * as assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { TimingPipe } from './timing.pipe';

describe('TimingPipe', () => {
  let pipe: TimingPipe;

  beforeEach(() => {
    pipe = new TimingPipe();
  });

  it('should format run times like the game, truncated to milliseconds', () => {
    assert.equal(pipe.transform(1), '1.000');
    assert.equal(pipe.transform(60), '1:00.000');
    assert.equal(pipe.transform(3600), '1:00:00.000');
    assert.equal(pipe.transform(3725.5), '1:02:05.500');
    assert.equal(pipe.transform(18.9999), '18.999');
    assert.equal(pipe.transform(18.009), '18.009');
  });

  it('should not lose a millisecond to decimal representation error', () => {
    // Stored as 1.00499999999999989..., which naive truncation shows as 1.004
    assert.equal(pipe.transform(1.005), '1.005');
  });
});
