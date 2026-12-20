import { after, afterEach, before, describe, it } from 'node:test';
import { matchesPartial, NULL_ID } from '@momentum/test-utils';
import * as assert from 'node:assert/strict';
import { Gamemode, TrackType } from '@momentum/constants';
import {
  prisma,
  valkey,
  req,
  db,
  registerE2ETestFile
} from './support/e2e-environment';

describe('User', () => {
  registerE2ETestFile();

  describe('user/maps/{mapID}/playStats', () => {
    describe('GET', () => {
      let user, token, map;

      before(async () => {
        [[user, token], map] = await Promise.all([
          db.createAndLoginUser(),
          db.createMapWithFullLeaderboards()
        ]);
      });

      afterEach(async () => {
        await db.cleanup('userTrackStats', 'userMapStats');
        await valkey.del(`trackstats:${user.id}`);
      });

      after(async () => {
        await db.cleanup('user', 'mMap');
      });

      it("should return the user's stats on the map", async () => {
        const lastPlayed = new Date();
        await prisma.userMapStats.create({
          data: {
            userID: user.id,
            mapID: map.id,
            timePlayed: 60_000
          }
        });
        await prisma.userTrackStats.create({
          data: {
            userID: user.id,
            mapID: map.id,
            gamemode: Gamemode.AHOP,
            trackType: TrackType.MAIN,
            trackNum: 1,
            attempts: 7,
            timePlayed: 50_000,
            completions: 1,
            firstCompletionDate: lastPlayed,
            firstCompletionAttempts: 7,
            firstCompletionTimePlayed: 50_000,
            lastPlayed
          }
        });

        const res = await req.get({
          url: `user/maps/${map.id}/playStats`,
          token,
          status: 200
        });

        assert.ok(
          matchesPartial(res.body, {
            timePlayed: 60_000,
            tracks: [
              {
                gamemode: Gamemode.AHOP,
                trackType: TrackType.MAIN,
                trackNum: 1,
                attempts: 7,
                timePlayed: 50_000,
                completions: 1,
                firstCompletionDate: lastPlayed.toISOString(),
                firstCompletionAttempts: 7,
                firstCompletionTimePlayed: 50_000,
                lastPlayed: lastPlayed.toISOString()
              }
            ]
          })
        );
      });

      it('should include stats that are still buffered', async () => {
        const prefix = `${map.id}:${Gamemode.AHOP}:${TrackType.BONUS}:1:`;
        await valkey.hset(`trackstats:${user.id}`, {
          _f: Date.now(),
          [`${prefix}a`]: 3,
          [`${prefix}t`]: 9000,
          [`${prefix}l`]: Date.now(),
          [`m:${map.id}:t`]: 9000
        });

        const res = await req.get({
          url: `user/maps/${map.id}/playStats`,
          token,
          status: 200
        });

        assert.ok(
          matchesPartial(res.body, {
            timePlayed: 9000,
            tracks: [
              {
                trackType: TrackType.BONUS,
                trackNum: 1,
                attempts: 3,
                timePlayed: 9000,
                completions: 0,
                firstCompletionDate: null
              }
            ]
          })
        );
      });

      it('should return empty stats for a map the user has never played', async () => {
        const res = await req.get({
          url: `user/maps/${map.id}/playStats`,
          token,
          status: 200
        });

        assert.deepEqual(res.body, {
          timePlayed: 0,
          firstPlayed: null,
          tracks: []
        });
      });

      it('should 404 for a map that does not exist', async () => {
        await req.get({
          url: `user/maps/${NULL_ID}/playStats`,
          token,
          status: 404
        });
      });

      it('should 401 when no access token is provided', async () => {
        await req.unauthorizedTest('user/maps/1/playStats', 'get');
      });
    });
  });
});
