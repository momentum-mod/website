import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Gamemode, TrackType } from '@momentum/constants';
import {
  bufferFieldPrefix,
  closedSessionDelta,
  mapBufferFieldPrefix,
  MAX_ATTEMPT_DURATION_MS,
  MIN_ATTEMPT_DURATION_MS,
  parseBuffer,
  parseSessionStatsState,
  runDuration,
  SessionStatsState
} from './track-stats.util';

describe('track stats util', () => {
  const base: SessionStatsState = {
    mapID: 1,
    gamemode: Gamemode.SURF,
    trackType: TrackType.MAIN,
    trackNum: 1,
    createdAt: 100_000
  };

  describe('closedSessionDelta', () => {
    it('should count an attempt and its time', () =>
      assert.deepEqual(closedSessionDelta(base, 110_000, false), {
        mapID: 1,
        gamemode: Gamemode.SURF,
        trackType: TrackType.MAIN,
        trackNum: 1,
        attempts: 1,
        time: 10_000,
        completed: false
      }));

    it('should count the time but not an attempt for a short run', () => {
      const delta = closedSessionDelta(
        base,
        base.createdAt + MIN_ATTEMPT_DURATION_MS - 1,
        false
      );
      assert.equal(delta.attempts, 0);
      assert.equal(delta.time, MIN_ATTEMPT_DURATION_MS - 1);
    });

    it('should always count a finished run as an attempt', () => {
      const delta = closedSessionDelta(base, base.createdAt + 500, true);
      assert.equal(delta.attempts, 1);
      // Completion is only credited once the replay is validated
      assert.equal(delta.completed, false);
    });

    it('should cap the time an attempt can add', () => {
      const delta = closedSessionDelta(
        base,
        base.createdAt + MAX_ATTEMPT_DURATION_MS * 2,
        false
      );
      assert.equal(delta.time, MAX_ATTEMPT_DURATION_MS);
    });

    it('should never add negative time', () => {
      const delta = closedSessionDelta(base, base.createdAt - 1000, false);
      assert.equal(delta.time, 0);
      assert.equal(delta.attempts, 0);
    });
  });

  describe('runDuration', () => {
    it('should be the time between them', () =>
      assert.equal(runDuration(100_000, 130_000), 30_000));

    it('should be capped like attempts', () =>
      assert.equal(
        runDuration(0, MAX_ATTEMPT_DURATION_MS * 2),
        MAX_ATTEMPT_DURATION_MS
      ));

    it('should never be negative', () =>
      assert.equal(runDuration(130_000, 100_000), 0));
  });

  describe('parseSessionStatsState', () => {
    it('should read the stored session fields', () =>
      assert.deepEqual(
        parseSessionStatsState({
          userID: '5',
          createdAt: '1000',
          mapID: '2',
          gamemode: '3',
          trackType: '0',
          trackNum: '1'
        }),
        { mapID: 2, gamemode: 3, trackType: 0, trackNum: 1, createdAt: 1000 }
      ));
  });

  describe('parseBuffer', () => {
    it('should group fields by track', () => {
      const main = bufferFieldPrefix(base);
      const bonus = bufferFieldPrefix({
        ...base,
        trackType: TrackType.BONUS,
        trackNum: 2
      });
      const { tracks, maps } = parseBuffer({
        _f: '123',
        [`${mapBufferFieldPrefix(1)}t`]: '7000',
        [`${main}a`]: '4',
        [`${main}t`]: '5000',
        [`${main}c`]: '1',
        [`${main}fa`]: '3',
        [`${main}ft`]: '4000',
        [`${main}fd`]: '999',
        [`${main}l`]: '1001',
        [`${bonus}a`]: '1',
        [`${bonus}t`]: '200',
        [`${bonus}l`]: '456'
      });

      assert.deepEqual(maps, [{ mapID: 1, time: 7000 }]);
      assert.deepEqual(tracks, [
        {
          mapID: 1,
          gamemode: Gamemode.SURF,
          trackType: TrackType.MAIN,
          trackNum: 1,
          attempts: 4,
          time: 5000,
          completions: 1,
          firstCompletionAttempts: 3,
          firstCompletionTime: 4000,
          firstCompletionDate: 999,
          lastPlayed: 1001
        },
        {
          mapID: 1,
          gamemode: Gamemode.SURF,
          trackType: TrackType.BONUS,
          trackNum: 2,
          attempts: 1,
          time: 200,
          completions: 0,
          firstCompletionAttempts: null,
          firstCompletionTime: null,
          firstCompletionDate: null,
          lastPlayed: 456
        }
      ]);
    });

    it('should handle an empty buffer', () =>
      assert.deepEqual(parseBuffer({}), { tracks: [], maps: [] }));
  });
});
