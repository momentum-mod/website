import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  Gamemode,
  RunAnnouncementReason,
  Style,
  TrackType
} from '@momentum/constants';
import {
  AnnouncedRun,
  buildRunAnnouncements,
  LobbyMemberActivity,
  StyleResult
} from './run-announcements.util';

describe('buildRunAnnouncements', () => {
  const RUNNER = 1;
  const RUNNER_STEAM_ID = '76561198000000001';

  const run = (overrides: Partial<AnnouncedRun> = {}): AnnouncedRun => ({
    userID: RUNNER,
    steamID: RUNNER_STEAM_ID,
    alias: 'runner',
    mapID: 10,
    mapName: 'bhop_test',
    gamemode: Gamemode.BHOP,
    trackType: TrackType.MAIN,
    trackNum: 1,
    time: 12.5,
    ...overrides
  });

  const result = (overrides: Partial<StyleResult> = {}): StyleResult => ({
    style: Style.NORMAL,
    isWR: false,
    isPB: false,
    totalRuns: 5,
    ...overrides
  });

  const member = (
    userID: number,
    overrides: Partial<LobbyMemberActivity> = {}
  ): LobbyMemberActivity => ({
    userID,
    isMapLobby: false,
    gamemode: Gamemode.BHOP,
    ...overrides
  });

  // Recipient userID -> what they were announced
  function byRecipient(
    announcements: ReturnType<typeof buildRunAnnouncements>
  ) {
    const recipients = new Map<
      number,
      { reasons: number; isWR: boolean; style: Style }
    >();
    for (const { userIDs, announcement } of announcements) {
      for (const userID of userIDs) {
        assert.ok(!recipients.has(userID), `${userID} announced to twice`);
        recipients.set(userID, {
          reasons: announcement.reasons,
          isWR: announcement.isWR,
          style: announcement.style
        });
      }
    }
    return recipients;
  }

  it('should announce a main WR to the map and lobby, once each', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ isWR: true, isPB: true, rank: 1, previousWRTime: 13 })],
        [2, 3],
        [member(3), member(4)]
      )
    );

    assert.deepEqual(
      recipients,
      new Map([
        [
          2,
          {
            reasons: RunAnnouncementReason.MAP,
            isWR: true,
            style: Style.NORMAL
          }
        ],
        [
          3,
          {
            reasons: RunAnnouncementReason.MAP | RunAnnouncementReason.LOBBY,
            isWR: true,
            style: Style.NORMAL
          }
        ],
        [
          4,
          {
            reasons: RunAnnouncementReason.LOBBY,
            isWR: true,
            style: Style.NORMAL
          }
        ]
      ])
    );
  });

  it('should never announce to the runner', () => {
    const announcements = buildRunAnnouncements(
      run(),
      [result({ isWR: true, isPB: true })],
      [RUNNER, 2],
      [member(RUNNER)]
    );

    assert.ok(!byRecipient(announcements).has(RUNNER));
  });

  it('should announce a main PB to the lobby only', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ isPB: true, rank: 3, previousPBTime: 14 })],
        [2],
        [member(3)]
      )
    );

    assert.deepEqual([...recipients.keys()], [3]);
    assert.equal(recipients.get(3).reasons, RunAnnouncementReason.LOBBY);
  });

  it('should not announce a non-PB to anyone but spectators', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ previousPBTime: 11 })],
        [2],
        [member(3), member(4, { spectatingSteamID: RUNNER_STEAM_ID })]
      )
    );

    assert.deepEqual(
      recipients,
      new Map([
        [
          4,
          {
            reasons: RunAnnouncementReason.SPECTATING,
            isWR: false,
            style: Style.NORMAL
          }
        ]
      ])
    );
  });

  for (const [name, overrides] of [
    ['stage', { trackType: TrackType.STAGE }],
    ['bonus', { trackType: TrackType.BONUS }]
  ] as const) {
    it(`should announce a ${name} WR to the lobby but not the map`, () => {
      const recipients = byRecipient(
        buildRunAnnouncements(
          run(overrides),
          [result({ isWR: true, isPB: true })],
          [2],
          [member(3)]
        )
      );

      assert.deepEqual([...recipients.keys()], [3]);
      assert.equal(recipients.get(3).reasons, RunAnnouncementReason.LOBBY);
    });

    it(`should not announce a ${name} PB to the lobby`, () => {
      const announcements = buildRunAnnouncements(
        run(overrides),
        [result({ isPB: true })],
        [],
        [member(3)]
      );

      assert.deepEqual(announcements, []);
    });
  }

  it('should announce a non-main style WR to the lobby only', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ style: Style.SIDEWAYS, isWR: true, isPB: true })],
        [2],
        [member(3)]
      )
    );

    assert.deepEqual([...recipients.keys()], [3]);
  });

  it('should not announce a non-main style PB to the lobby', () => {
    const announcements = buildRunAnnouncements(
      run(),
      [result({ style: Style.SIDEWAYS, isPB: true })],
      [],
      [member(3)]
    );

    assert.deepEqual(announcements, []);
  });

  it('should treat Pro as the main climb style, not Teleport', () => {
    const climbRun = run({ gamemode: Gamemode.CLIMB_KZT });

    // A Teleport WR is a non-main style WR
    let recipients = byRecipient(
      buildRunAnnouncements(
        climbRun,
        [result({ style: Style.TELEPORT, isWR: true, isPB: true })],
        [2],
        [member(3, { gamemode: Gamemode.CLIMB_KZT })]
      )
    );
    assert.deepEqual([...recipients.keys()], [3]);

    // A Pro WR goes to the map
    recipients = byRecipient(
      buildRunAnnouncements(
        climbRun,
        [result({ style: Style.PRO, isWR: true, isPB: true })],
        [2],
        []
      )
    );
    assert.deepEqual([...recipients.keys()], [2]);
  });

  it('should announce the most notable of a run’s styles', () => {
    // A Pro run that's a Teleport WR but only a Pro PB
    const recipients = byRecipient(
      buildRunAnnouncements(
        run({ gamemode: Gamemode.CLIMB_MOM }),
        [
          result({ style: Style.PRO, isPB: true }),
          result({ style: Style.TELEPORT, isWR: true, isPB: true })
        ],
        [],
        [member(3, { gamemode: Gamemode.CLIMB_MOM })]
      )
    );

    assert.deepEqual(recipients.get(3), {
      reasons: RunAnnouncementReason.LOBBY,
      isWR: true,
      style: Style.TELEPORT
    });
  });

  it('should prefer the style the run was done in when equally notable', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run({ gamemode: Gamemode.CLIMB_MOM }),
        [
          result({ style: Style.PRO, isWR: true, isPB: true }),
          result({ style: Style.TELEPORT, isWR: true, isPB: true })
        ],
        [2],
        [member(3, { gamemode: Gamemode.CLIMB_MOM })]
      )
    );

    assert.equal(recipients.get(2).style, Style.PRO);
    assert.equal(recipients.get(3).style, Style.PRO);
  });

  it('should only announce to map lobby members in the same gamemode', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ isWR: true, isPB: true })],
        [],
        [
          member(3, { isMapLobby: true }),
          member(4, { isMapLobby: true, gamemode: Gamemode.SURF }),
          member(5, {
            isMapLobby: true,
            gamemode: Gamemode.SURF,
            spectatingSteamID: RUNNER_STEAM_ID
          })
        ]
      )
    );

    assert.deepEqual([...recipients.keys()], [3]);
  });

  for (const [name, runResult] of [
    ['WR', result({ isWR: true, isPB: true })],
    ['PB', result({ isPB: true })]
  ] as const) {
    it(`should announce a main ${name} to hosted lobby members in any gamemode or none`, () => {
      const recipients = byRecipient(
        buildRunAnnouncements(
          run(),
          [runResult],
          [],
          [
            member(3, { gamemode: Gamemode.SURF }),
            member(4, { gamemode: undefined })
          ]
        )
      );

      assert.deepEqual([...recipients.keys()], [3, 4]);
      assert.equal(recipients.get(3).reasons, RunAnnouncementReason.LOBBY);
      assert.equal(recipients.get(4).reasons, RunAnnouncementReason.LOBBY);
    });
  }

  it('should not announce a non-PB to hosted lobby members in other gamemodes', () => {
    const announcements = buildRunAnnouncements(
      run(),
      [result()],
      [],
      [
        member(3, {
          gamemode: Gamemode.SURF,
          spectatingSteamID: RUNNER_STEAM_ID
        })
      ]
    );

    assert.deepEqual(announcements, []);
  });

  it('should tell spectators about every completion, with every reason that applies', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ isWR: true, isPB: true })],
        [3],
        [member(3, { spectatingSteamID: RUNNER_STEAM_ID })]
      )
    );

    assert.equal(
      recipients.get(3).reasons,
      RunAnnouncementReason.MAP |
        RunAnnouncementReason.LOBBY |
        RunAnnouncementReason.SPECTATING
    );
  });

  it('should only count spectators of the runner', () => {
    const recipients = byRecipient(
      buildRunAnnouncements(
        run(),
        [result({ isPB: true })],
        [],
        [member(3, { spectatingSteamID: '76561198000000002' })]
      )
    );

    assert.equal(recipients.get(3).reasons, RunAnnouncementReason.LOBBY);
  });

  it('should compare a WR to the previous WR and a PB to the previous PB', () => {
    const [wr] = buildRunAnnouncements(
      run(),
      [
        result({
          isWR: true,
          isPB: true,
          rank: 1,
          previousWRTime: 13,
          previousPBTime: 15
        })
      ],
      [2],
      []
    );
    assert.equal(wr.announcement.previousTime, 13);
    assert.equal(wr.announcement.rank, 1);

    const [pb] = buildRunAnnouncements(
      run(),
      [result({ isPB: true, rank: 4, previousPBTime: 15 })],
      [],
      [member(3)]
    );
    assert.equal(pb.announcement.previousTime, 15);
    assert.equal(pb.announcement.rank, 4);
  });

  it('should leave out the rank of a run that isn’t a PB', () => {
    const [announcement] = buildRunAnnouncements(
      run(),
      [result({ rank: 4, previousPBTime: 11 })],
      [],
      [member(3, { spectatingSteamID: RUNNER_STEAM_ID })]
    );

    assert.equal(announcement.announcement.rank, undefined);
    assert.equal(announcement.announcement.previousTime, 11);
  });
});
