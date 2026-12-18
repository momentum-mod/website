/**
 * Formats a duration in seconds as a digital clock string (`h:mm:ss.fff`),
 * truncating (never rounding) to the given number of fractional digits.
 * Leading zero units are omitted, so short times read as `5.123` and
 * `1:05.123`. For run times, splits and comparison diffs.
 *
 * Doubles can't store most decimal times exactly (1.005 is stored as
 * 1.00499999999999989...), so truncating the double directly would lose a
 * millisecond about half the time. The value is snapped to the nearest whole
 * nanosecond first, which absorbs that error, and everything after is integer
 * math.
 *
 * Panorama copies this file along with the rest of the constants, so it must
 * stay self-contained (no imports). The game's `MomUtil::FormatTime` is a
 * separate C++ copy, kept in line by testing the same cases.
 *
 * @example
 * formatDurationDigital(5.1239, 3); // "5.123"
 * formatDurationDigital(65.1239, 3); // "1:05.123"
 * formatDurationDigital(3725.5, 2); // "1:02:05.50"
 * formatDurationDigital(-0.0004, 3, true); // "-0.000"
 * formatDurationDigital(0.0004, 3, true); // "+0.000"
 * formatDurationDigital(0, 3, true); // "0.000"
 *
 * @param seconds Duration in seconds. May be negative; the magnitude is what
 * gets formatted.
 * @param fractionalDigits Digits after the decimal point, 0 (none) to 9
 * (nanoseconds). Clamped to that range.
 * @param includeSign If true, prefix `+` for positive and `-` for negative
 * values. The sign is taken from the raw value, before truncation, so a tiny
 * non-zero value still gets a sign. Exactly 0 never gets one.
 */
export function formatDurationDigital(
  seconds: number,
  fractionalDigits: number,
  includeSign = false
): string {
  const digits = Math.min(Math.max(Math.trunc(fractionalDigits), 0), 9);

  const sign = includeSign ? (seconds > 0 ? '+' : seconds < 0 ? '-' : '') : '';

  // Exact as an integer up to 2^53 ns (~104 days), so the divisions below truncate exactly like integer division
  const totalNanos = Math.round(Math.abs(seconds) * 1e9);
  const units = Math.trunc(totalNanos / 10 ** (9 - digits));

  const scale = 10 ** digits;
  const fraction = units % scale;
  const wholeSeconds = Math.trunc(units / scale);
  const secs = wholeSeconds % 60;
  const minutes = Math.trunc(wholeSeconds / 60) % 60;
  const hours = Math.trunc(wholeSeconds / 3600);

  const fractionStr = digits > 0 ? `.${padNumber(fraction, digits)}` : '';

  if (hours > 0)
    return `${sign}${hours}:${padNumber(minutes, 2)}:${padNumber(secs, 2)}${fractionStr}`;
  if (minutes > 0)
    return `${sign}${minutes}:${padNumber(secs, 2)}${fractionStr}`;
  return `${sign}${secs}${fractionStr}`;
}

function padNumber(value: number, width: number): string {
  return value.toString().padStart(width, '0');
}
