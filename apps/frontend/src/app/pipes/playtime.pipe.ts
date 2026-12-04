import { Pipe, PipeTransform } from '@angular/core';
import { ThousandsSuffixPipe } from './thousands-suffix.pipe';

/**
 * Formats a duration in milliseconds as a rough amount of time played, to the
 * largest sensible unit.
 *
 * @example
 * 45000 | playtime // 45s
 * 5400000 | playtime // 1h 30m
 * 1234 * 3600000 | playtime // 1.2Kh
 */
@Pipe({ name: 'playtime', standalone: true })
export class PlaytimePipe implements PipeTransform {
  private static readonly thousandsSuffix = new ThousandsSuffixPipe();

  transform(input: number | null | undefined): string {
    if (input == null || Number.isNaN(+input)) return '-';

    const totalSeconds = Math.floor(Math.max(+input, 0) / 1000);
    if (totalSeconds < 60) return `${totalSeconds}s`;

    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) return `${totalMinutes}m`;

    const hours = Math.floor(totalMinutes / 60);
    if (hours < 100) {
      const minutes = totalMinutes % 60;
      return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }

    return `${PlaytimePipe.thousandsSuffix.transform(hours, hours < 1000 ? 0 : 1)}h`;
  }
}
