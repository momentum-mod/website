import * as Bitflags from '@momentum/bitflags';
import {
  Flags,
  Gamemode,
  GamemodeMainStyle,
  RunAnnouncement,
  RunAnnouncementReason,
  Style,
  TrackType
} from '@momentum/constants';

export interface AnnouncedRun {
  userID: number;
  steamID: string;
  alias: string;
  mapID: number;
  mapName: string;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  time: number;
}

/** The outcome of a run on one of the style leaderboards it was submitted to. */
export interface StyleResult {
  style: Style;
  isWR: boolean;
  isPB: boolean;
  rank?: number;
  totalRuns: number;
  previousPBTime?: number;
  previousWRTime?: number;
}

export interface LobbyMemberActivity {
  userID: number;
  isMapLobby: boolean;
  gamemode?: Gamemode;
  spectatingSteamID?: string;
}

/**
 * Whether a result is a main track WR in the gamemode's main style, the only
 * kind announced to everyone on the map.
 */
export function isMainWR(run: AnnouncedRun, result: StyleResult): boolean {
  return result.isWR && isMainLeaderboard(run, result);
}

/**
 * Work out who hears about a run, and what. Each recipient gets one
 * announcement for the most notable of the run's results that concerns them,
 * so a WR and PB for the same run never both arrive.
 *
 * @param results - Ordered with the style the run was done in first, which
 * wins ties.
 * @param mapPlayers - Everyone on the run's map in its gamemode.
 * @param lobbyMembers - Everyone in the runner's lobby.
 */
export function buildRunAnnouncements(
  run: AnnouncedRun,
  results: StyleResult[],
  mapPlayers: number[],
  lobbyMembers: LobbyMemberActivity[]
): { userIDs: number[]; announcement: RunAnnouncement }[] {
  const recipientReasons = new Map<number, number>();
  const addReason = (userID: number, reason: RunAnnouncementReason) => {
    if (userID === run.userID) return;
    recipientReasons.set(
      userID,
      Bitflags.add(recipientReasons.get(userID) ?? 0, reason)
    );
  };

  for (const userID of mapPlayers) {
    addReason(userID, RunAnnouncementReason.MAP);
  }
  for (const member of lobbyMembers) {
    const isSameGamemode = member.gamemode === run.gamemode;
    // Map lobbies are joined automatically, so only hosted ones hear about
    // other gamemodes
    if (isSameGamemode || !member.isMapLobby) {
      addReason(member.userID, RunAnnouncementReason.LOBBY);
    }
    if (isSameGamemode && member.spectatingSteamID === run.steamID) {
      addReason(member.userID, RunAnnouncementReason.SPECTATING);
    }
  }

  const ranked = results
    .map((result) => ({ result, ...notability(run, result) }))
    .toSorted((a, b) => b.level - a.level);

  const groups = new Map<
    string,
    { userIDs: number[]; announcement: RunAnnouncement }
  >();
  for (const [userID, reasons] of recipientReasons) {
    const chosen = ranked.find((entry) => Bitflags.has(entry.reasons, reasons));
    if (!chosen) continue;

    const deliveredReasons = (chosen.reasons &
      reasons) as Flags<RunAnnouncementReason>;
    const key = `${chosen.result.style}:${deliveredReasons}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        userIDs: [],
        announcement: toAnnouncement(run, chosen.result, deliveredReasons)
      };
      groups.set(key, group);
    }
    group.userIDs.push(userID);
  }

  return [...groups.values()];
}

function isMainLeaderboard(run: AnnouncedRun, result: StyleResult): boolean {
  return (
    run.trackType === TrackType.MAIN &&
    result.style === GamemodeMainStyle.get(run.gamemode)
  );
}

/**
 * How notable a result is, and who it's announced to. Each level's reasons
 * include every lower level's, so a recipient's announcement carries every
 * reason they have.
 */
function notability(
  run: AnnouncedRun,
  result: StyleResult
): { level: number; reasons: number } {
  const isMain = isMainLeaderboard(run, result);
  if (result.isWR && isMain) {
    return {
      level: 3,
      reasons:
        RunAnnouncementReason.MAP |
        RunAnnouncementReason.LOBBY |
        RunAnnouncementReason.SPECTATING
    };
  } else if (result.isWR) {
    return {
      level: 2,
      reasons: RunAnnouncementReason.LOBBY | RunAnnouncementReason.SPECTATING
    };
  } else if (result.isPB && isMain) {
    return {
      level: 1,
      reasons: RunAnnouncementReason.LOBBY | RunAnnouncementReason.SPECTATING
    };
  } else {
    return { level: 0, reasons: RunAnnouncementReason.SPECTATING };
  }
}

function toAnnouncement(
  run: AnnouncedRun,
  result: StyleResult,
  reasons: Flags<RunAnnouncementReason>
): RunAnnouncement {
  return {
    reasons,
    userID: run.userID,
    steamID: run.steamID,
    alias: run.alias,
    mapID: run.mapID,
    mapName: run.mapName,
    gamemode: run.gamemode,
    trackType: run.trackType,
    trackNum: run.trackNum,
    style: result.style,
    time: run.time,
    isWR: result.isWR,
    isPB: result.isPB,
    rank: result.isPB ? result.rank : undefined,
    totalRuns: result.totalRuns,
    previousTime: result.isWR ? result.previousWRTime : result.previousPBTime
  };
}
