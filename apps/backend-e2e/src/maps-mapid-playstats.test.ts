import { after, before, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { NULL_ID } from '@momentum/test-utils';
import { Gamemode, TrackType } from '@momentum/constants';
import {
  prisma,
  req,
  db,
  registerE2ETestFile
} from './support/e2e-environment';

describe('Maps', () => {
  registerE2ETestFile();

  describe('maps/{mapID}/playStats', () => {
    describe('GET', () => {
      let map;

      before(async () => {
        map = await db.createMapWithFullLeaderboards(undefined, [
          Gamemode.BHOP
        ]);
        const [u1, u2, u3] = await db.createUsers(3);
        const base = { mapID: map.id, gamemode: Gamemode.BHOP };
        await prisma.userTrackStats.createMany({
          data: [
            {
              ...base,
              userID: u1.id,
              trackType: TrackType.MAIN,
              trackNum: 1,
              attempts: 5,
              timePlayed: 10_000,
              completions: 2,
              firstCompletionDate: new Date(),
              firstCompletionAttempts: 4,
              firstCompletionTimePlayed: 8000
            },
            {
              ...base,
              userID: u2.id,
              trackType: TrackType.MAIN,
              trackNum: 1,
              attempts: 3,
              timePlayed: 6000
            },
            // Backfilled: completed before stats were tracked
            {
              ...base,
              userID: u3.id,
              trackType: TrackType.MAIN,
              trackNum: 1,
              completions: 1,
              firstCompletionDate: new Date()
            },
            {
              ...base,
              userID: u2.id,
              trackType: TrackType.BONUS,
              trackNum: 1,
              attempts: 1,
              timePlayed: 500
            },
            // Nothing left after a deleted run cleared its completion, so not
            // a player
            {
              ...base,
              userID: u3.id,
              trackType: TrackType.BONUS,
              trackNum: 1
            }
          ]
        });
      });

      after(async () => {
        await db.cleanup('mMap', 'user');
      });

      it("should aggregate players' stats per track", async () => {
        const res = await req.get({
          url: `maps/${map.id}/playStats`,
          query: { gamemode: Gamemode.BHOP },
          status: 200
        });

        assert.deepEqual(res.body, [
          {
            gamemode: Gamemode.BHOP,
            trackType: TrackType.MAIN,
            trackNum: 1,
            // Including the backfilled completion, so it reads as 2 / 3
            players: 3,
            uniqueCompletions: 2,
            completions: 3,
            timePlayed: 16_000,
            completionRate: 2 / 3,
            avgFirstCompletionAttempts: 4,
            avgFirstCompletionTime: 8000
          },
          {
            gamemode: Gamemode.BHOP,
            trackType: TrackType.BONUS,
            trackNum: 1,
            players: 1,
            uniqueCompletions: 0,
            completions: 0,
            timePlayed: 500,
            completionRate: 0,
            avgFirstCompletionAttempts: null,
            avgFirstCompletionTime: null
          }
        ]);
      });

      it('should 400 without a gamemode', async () => {
        await req.get({ url: `maps/${map.id}/playStats`, status: 400 });
      });

      it('should 404 for a map that does not exist', async () => {
        await req.get({
          url: `maps/${NULL_ID}/playStats`,
          query: { gamemode: Gamemode.AHOP },
          status: 404
        });
      });
    });
  });
});
