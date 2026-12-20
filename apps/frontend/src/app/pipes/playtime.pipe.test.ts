import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PlaytimePipe } from './playtime.pipe';

describe('PlaytimePipe', () => {
  const pipe = new PlaytimePipe();
  const s = 1000;
  const m = 60 * s;
  const h = 60 * m;

  it('should show seconds under a minute', () =>
    assert.equal(pipe.transform(45 * s + 500), '45s'));

  it('should show minutes under an hour', () =>
    assert.equal(pipe.transform(59 * m + 59 * s), '59m'));

  it('should show hours and minutes under 100 hours', () => {
    assert.equal(pipe.transform(h + 30 * m), '1h 30m');
    assert.equal(pipe.transform(5 * h), '5h');
  });

  it('should show only hours above 100 hours', () => {
    assert.equal(pipe.transform(150 * h + 20 * m), '150h');
    assert.equal(pipe.transform(1234 * h), '1.2Kh');
  });

  it('should handle missing values', () => {
    assert.equal(pipe.transform(null), '-');
    assert.equal(pipe.transform(undefined), '-');
  });

  it('should not go negative', () => assert.equal(pipe.transform(-5), '0s'));
});
