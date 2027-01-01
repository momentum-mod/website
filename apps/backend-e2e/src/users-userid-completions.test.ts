import { after, before, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { NULL_ID } from '@momentum/test-utils';
import { UserCompletionDto } from '../../backend/src/app/dto';
import {
  Gamemode,
  LeaderboardType,
  MapStatus,
  Style,
  TrackType
} from '@momentum/constants';
import { req, db, registerE2ETestFile } from './support/e2e-environment';

describe('Users', () => {
  registerE2ETestFile();

  describe('users/{userID}/completions', () => {
    describe('GET', () => {
      let user, otherUser;

      const leaderboard = (
        trackType: TrackType,
        trackNum: number,
        tier: number | null,
        type = LeaderboardType.RANKED,
        style = Style.NORMAL,
        gamemode = Gamemode.AHOP
      ) => ({ gamemode, trackType, trackNum, style, tier, type });

      const createMap = (
        data: ReturnType<typeof leaderboard>[],
        status = MapStatus.APPROVED
      ) => db.createMap({ status, leaderboards: { createMany: { data } } });

      before(async () => {
        [user, otherUser] = await db.createUsers(2);

        const { MAIN, STAGE, BONUS } = TrackType;
        const { RANKED, UNRANKED, HIDDEN, IN_SUBMISSION } = LeaderboardType;

        const map1 = await createMap([
          leaderboard(MAIN, 1, 2),
          leaderboard(MAIN, 1, 2, RANKED, Style.LOW_GRAVITY),
          leaderboard(STAGE, 1, null),
          leaderboard(STAGE, 2, null),
          leaderboard(BONUS, 1, 4),
          leaderboard(BONUS, 2, 3, UNRANKED),
          leaderboard(BONUS, 3, 3, HIDDEN)
        ]);
        const map2 = await createMap([
          leaderboard(MAIN, 1, 2),
          leaderboard(BONUS, 1, 5)
        ]);
        const climbMap = await createMap([
          leaderboard(MAIN, 1, 1, RANKED, Style.PRO, Gamemode.CLIMB_KZT),
          leaderboard(MAIN, 1, 1, RANKED, Style.TELEPORT, Gamemode.CLIMB_KZT)
        ]);
        const testingMap = await createMap(
          [leaderboard(MAIN, 1, 2, IN_SUBMISSION)],
          MapStatus.PUBLIC_TESTING
        );
        const disabledMap = await createMap(
          [leaderboard(MAIN, 1, 2)],
          MapStatus.DISABLED
        );

        await Promise.all([
          db.createLbRun({ map: map1, user }),
          db.createLbRun({ map: map1, user, style: Style.LOW_GRAVITY }),
          db.createLbRun({ map: map1, user, trackType: STAGE, trackNum: 2 }),
          db.createLbRun({ map: map1, user, trackType: BONUS, trackNum: 1 }),
          db.createLbRun({ map: map1, user, trackType: BONUS, trackNum: 2 }),
          db.createLbRun({ map: map1, user, trackType: BONUS, trackNum: 3 }),
          db.createLbRun({
            map: climbMap,
            user,
            gamemode: Gamemode.CLIMB_KZT,
            style: Style.TELEPORT
          }),
          db.createLbRun({ map: testingMap, user }),
          db.createLbRun({ map: disabledMap, user }),
          db.createLbRun({ map: map1, user: otherUser }),
          db.createLbRun({ map: map2, user: otherUser })
        ]);
      });

      after(() => db.cleanup('leaderboardRun', 'pastRun', 'user', 'mMap'));

      const row = (
        gamemode: Gamemode,
        trackType: TrackType,
        type: LeaderboardType,
        tier: number | null,
        completed: number,
        total: number
      ) => ({ gamemode, trackType, type, tier, completed, total });

      it("should count the user's completions by gamemode, track type, leaderboard type and tier", async () => {
        const res = await req.get({
          url: `users/${user.id}/completions`,
          status: 200,
          validateArray: UserCompletionDto
        });

        const { MAIN, STAGE, BONUS } = TrackType;
        const { RANKED, UNRANKED } = LeaderboardType;
        assert.deepEqual(res.body, [
          row(Gamemode.CLIMB_KZT, MAIN, RANKED, 1, 1, 1),
          row(Gamemode.AHOP, MAIN, RANKED, 2, 1, 2),
          row(Gamemode.AHOP, STAGE, RANKED, null, 1, 2),
          row(Gamemode.AHOP, BONUS, RANKED, 4, 1, 1),
          row(Gamemode.AHOP, BONUS, RANKED, 5, 0, 1),
          row(Gamemode.AHOP, BONUS, UNRANKED, 3, 1, 1)
        ]);
      });

      it('should still return totals for a user with no completions', async () => {
        const newUser = await db.createUser();

        const res = await req.get({
          url: `users/${newUser.id}/completions`,
          status: 200,
          validateArray: UserCompletionDto
        });

        assert.equal(res.body.length, 6);
        assert.ok(res.body.every(({ completed }) => completed === 0));
      });

      it('should 404 if the user does not exist', () =>
        req.get({ url: `users/${NULL_ID}/completions`, status: 404 }));
    });
  });
});
