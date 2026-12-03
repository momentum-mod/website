import { Gamemode } from '../enums/gamemode.enum';
import { double } from '../types/utils/numeric.type';
import { CompleteMap } from '../types/utils/compete-map.type';

/**
 * The tick intervals (inverse of tickrate) each gamemode uses, as the exact
 * intended values. The engine ticks on the float32 cast of these, but the game
 * times runs and writes replay headers (format v3+) with these exact doubles.
 *
 * | Tick Rate | Tick Interval |
 * |-----------|---------------|
 * | 66        | 0.015         |
 * | 100       | 0.01          |
 * | 125       | 0.008         |
 * | 128       | 0.0078125     |
 */
// prettier-ignore
export const TickIntervals: ReadonlyMap<Gamemode, double> = new Map([
  [Gamemode.AHOP,           0.015],
  [Gamemode.BHOP,           0.01],
  [Gamemode.BHOP_HL1,       0.01],
  [Gamemode.CLIMB_MOM,      0.0078125],
  [Gamemode.CLIMB_KZT,      0.0078125],
  [Gamemode.CLIMB_16,       0.01],
  [Gamemode.CONC,           0.01],
  [Gamemode.DEFRAG_CPM,     0.008],
  [Gamemode.DEFRAG_VQ3,     0.008],
  [Gamemode.DEFRAG_VTG,     0.008],
  [Gamemode.RJ,             0.015],
  [Gamemode.SJ,             0.015],
  [Gamemode.SURF,           0.015]
]) satisfies CompleteMap<Gamemode>;
