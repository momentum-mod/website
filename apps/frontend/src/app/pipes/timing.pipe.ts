import { Pipe, PipeTransform } from '@angular/core';
import { formatDurationDigital } from '@momentum/constants';

/**
 * Formats a run time in seconds the same way the game does, e.g. `5.123`,
 * `1:05.123` or `1:02:05.500`, truncated to milliseconds.
 */
@Pipe({ name: 'timing', standalone: true })
export class TimingPipe implements PipeTransform {
  transform(input: number): string {
    return formatDurationDigital(input, 3);
  }
}
