import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  Gamemode,
  LeaderboardType,
  TrackType,
  UserCompletion
} from '@momentum/constants';
import { groupUserCompletions } from './grouped-user-completions.util';

describe('groupUserCompletions', () => {
  const { SURF, BHOP } = Gamemode;
  const { MAIN, STAGE, BONUS } = TrackType;
  const { RANKED, UNRANKED } = LeaderboardType;

  const row = (
    gamemode: Gamemode,
    trackType: TrackType,
    type: LeaderboardType,
    tier: number | null,
    completed: number,
    total: number
  ): UserCompletion => ({ gamemode, trackType, type, tier, completed, total });

  const completions = [
    row(SURF, MAIN, RANKED, 1, 3, 3),
    row(SURF, MAIN, RANKED, 2, 1, 3),
    row(SURF, MAIN, UNRANKED, 1, 2, 4),
    row(SURF, STAGE, RANKED, null, 5, 8),
    row(SURF, BONUS, RANKED, 2, 0, 2),
    row(BHOP, MAIN, UNRANKED, 10, 0, 1)
  ];

  it('should sum completions per track type and tier', () => {
    const [surf, ...others] = groupUserCompletions(completions, RANKED);

    assert.equal(others.length, 0);
    assert.equal(surf.gamemode, SURF);
    assert.deepEqual(surf.main, { completed: 4, total: 6, percent: 66.6 });
    assert.deepEqual(surf.stages, { completed: 5, total: 8, percent: 62.5 });
    assert.deepEqual(surf.bonuses, { completed: 0, total: 2, percent: 0 });

    assert.deepEqual(
      surf.tiers.map(({ tier }) => tier),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    assert.deepEqual(surf.tiers[1], {
      tier: 2,
      main: { completed: 1, total: 3, percent: 33.3 },
      bonuses: { completed: 0, total: 2, percent: 0 }
    });
    assert.equal(surf.tiers[2].main.total, 0);
  });

  it('should only include tracks of the given leaderboard type', () => {
    const [surf, bhop] = groupUserCompletions(completions, UNRANKED);

    assert.deepEqual(surf.main, { completed: 2, total: 4, percent: 50 });
    assert.equal(surf.stages.total, 0);
    assert.equal(bhop.gamemode, BHOP);
    assert.equal(bhop.tiers[9].main.total, 1);
  });

  it('should not round up to 100%', () => {
    const [surf] = groupUserCompletions(
      [row(SURF, MAIN, RANKED, 1, 9999, 10000)],
      RANKED
    );

    assert.equal(surf.main.percent, 99.9);
  });
});
