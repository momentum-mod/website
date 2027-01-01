import {
  Gamemode,
  LeaderboardType,
  TrackType,
  UserCompletion
} from '@momentum/constants';

export interface CompletionCount {
  completed: number;
  total: number;
  /** Rounded down to one decimal place, so only 100 if everything is completed */
  percent: number;
}

export interface GroupedUserCompletions {
  gamemode: Gamemode;
  main: CompletionCount;
  stages: CompletionCount;
  bonuses: CompletionCount;
  /** Always has every tier from 1 to 10 */
  tiers: Array<{
    tier: number;
    main: CompletionCount;
    bonuses: CompletionCount;
  }>;
}

/**
 * Group completions of either ranked or unranked tracks by gamemode. Gamemodes
 * without any such tracks are left out.
 */
export function groupUserCompletions(
  completions: UserCompletion[],
  type: LeaderboardType
): GroupedUserCompletions[] {
  const byGamemode = Map.groupBy(
    completions.filter((row) => row.type === type),
    ({ gamemode }) => gamemode
  );

  return Array.from(byGamemode, ([gamemode, rows]) => {
    const count = (trackType: TrackType, tier?: number) =>
      sumCompletions(
        rows.filter(
          (row) =>
            row.trackType === trackType &&
            (tier === undefined || row.tier === tier)
        )
      );

    return {
      gamemode,
      main: count(TrackType.MAIN),
      stages: count(TrackType.STAGE),
      bonuses: count(TrackType.BONUS),
      tiers: Array.from({ length: 10 }, (_, i) => ({
        tier: i + 1,
        main: count(TrackType.MAIN, i + 1),
        bonuses: count(TrackType.BONUS, i + 1)
      }))
    };
  });
}

function sumCompletions(rows: UserCompletion[]): CompletionCount {
  const completed = rows.reduce((sum, row) => sum + row.completed, 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  return {
    completed,
    total,
    percent: total > 0 ? Math.floor((completed * 1000) / total) / 10 : 0
  };
}
