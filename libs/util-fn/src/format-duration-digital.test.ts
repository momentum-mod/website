import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatDurationDigital as format } from './format-duration-digital';

// Same cases as the game's unittest_momentum (time_format_test.cpp), which
// tests MomUtil::FormatTime. Keep the two in line.

/** Expected string for an exact whole number of milliseconds */
function fromMillis(ms: bigint): string {
  const hours = ms / 3_600_000n;
  const minutes = (ms / 60_000n) % 60n;
  const secs = (ms / 1000n) % 60n;
  const fraction = `.${String(ms % 1000n).padStart(3, '0')}`;
  const pad = (n: bigint) => String(n).padStart(2, '0');

  if (hours > 0n) return `${hours}:${pad(minutes)}:${pad(secs)}${fraction}`;
  if (minutes > 0n) return `${minutes}:${pad(secs)}${fraction}`;
  return `${secs}${fraction}`;
}

// Tick interval as the double the game uses and as an exact fraction num / den
const intervals = [
  { name: '66 tick', value: 0.015, num: 3n, den: 200n },
  { name: '100 tick', value: 0.01, num: 1n, den: 100n },
  { name: '125 tick', value: 0.008, num: 1n, den: 125n },
  { name: '128 tick', value: 0.0078125, num: 1n, den: 128n }
];

/**
 * (ticks + 0 or 0.5) * interval, computed the way the game's timer does, must
 * show its exactly truncated millisecond
 */
function checkTick(
  { name, value, num, den }: (typeof intervals)[number],
  ticks: bigint,
  halfTick: boolean
) {
  const seconds = (Number(ticks) + (halfTick ? 0.5 : 0)) * value;
  const doubledTicks = 2n * ticks + (halfTick ? 1n : 0n);
  const expected = fromMillis((doubledTicks * num * 1000n) / (2n * den));

  assert.equal(
    format(seconds, 3),
    expected,
    `${name}, ticks ${ticks}${halfTick ? ' + 0.5' : ''}`
  );
}

describe('formatDurationDigital', () => {
  it('lays out hours, minutes and seconds', () => {
    assert.equal(format(0, 3), '0.000');
    assert.equal(format(5.1239, 3), '5.123');
    assert.equal(format(65.1239, 3), '1:05.123');
    assert.equal(format(600, 3), '10:00.000');
    assert.equal(format(3725.5, 2), '1:02:05.50');
    assert.equal(format(36_000.001, 3), '10:00:00.001');
    assert.equal(format(360_000, 3), '100:00:00.000');
  });

  it('truncates to the given precision', () => {
    assert.equal(format(59.999, 0), '59');
    assert.equal(format(61.999, 0), '1:01');
    assert.equal(format(5.678, 1), '5.6');
    assert.equal(format(5.678, 2), '5.67');
    assert.equal(format(5.05, 4), '5.0500');
    assert.equal(format(1.000_000_001, 9), '1.000000001');
  });

  it('clamps out of range precision', () => {
    assert.equal(format(5.678, -1), '5');
    assert.equal(format(1.5, 12), '1.500000000');
    assert.equal(format(1.5, 2.5), '1.50');
  });

  it('adds a sign from the raw value when asked', () => {
    assert.equal(format(-1.5, 3, true), '-1.500');
    assert.equal(format(1.5, 3, true), '+1.500');
    assert.equal(format(-65.1239, 3, true), '-1:05.123');
    assert.equal(format(-0.0004, 3, true), '-0.000');
    assert.equal(format(0.0004, 3, true), '+0.000');
    assert.equal(format(0, 3, true), '0.000');
    assert.equal(format(-0, 3, true), '0.000');
    assert.equal(format(-1.5, 3), '1.500');
  });

  it("doesn't lose a millisecond to decimal representation error", () => {
    // Each of these is stored just below its decimal value
    assert.equal(format(1.005, 3), '1.005');
    assert.equal(format(35.896, 3), '35.896');
    assert.equal(format(1000 * 0.01, 3), '10.000');
  });

  it('shows the exact millisecond for every tick of the first 100k', () => {
    for (const interval of intervals) {
      for (let ticks = 0n; ticks < 100_000n; ticks++) {
        checkTick(interval, ticks, false);
        checkTick(interval, ticks, true);
      }
    }
  });

  it('shows the exact millisecond for sampled ticks up to 10 hours', () => {
    for (const interval of intervals) {
      const maxTicks = (36_000n * interval.den) / interval.num;
      for (let ticks = 100_000n; ticks <= maxTicks; ticks += 97n) {
        checkTick(interval, ticks, false);
        checkTick(interval, ticks, true);
      }
    }
  });
});
