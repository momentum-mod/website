import { Gamemode, TrackType } from '@momentum/constants';

/** Shorter runs add their time but don't count as attempts */
export const MIN_ATTEMPT_DURATION_MS = 3000;

/**
 * Most time a single attempt can add. Main runs on staged maps keep going
 * through stage restarts, so can last hours.
 */
export const MAX_ATTEMPT_DURATION_MS = 24 * 60 * 60 * 1000;

export interface TrackKey {
  mapID: number;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
}

/** Run time to add to a user's time on a map. */
export interface MapTimeDelta {
  mapID: number;
  /** Milliseconds */
  time: number;
}

/** A change to buffer for one of a user's tracks. */
export interface TrackStatsDelta extends TrackKey {
  attempts: number;
  /** Milliseconds */
  time: number;
  completed: boolean;
}

/** The parts of a run session's stored data stat accounting needs. */
export interface SessionStatsState extends TrackKey {
  /** Wall clock ms */
  createdAt: number;
}

export function parseSessionStatsState(
  fields: Record<string, string>
): SessionStatsState {
  return {
    mapID: Number(fields.mapID),
    gamemode: Number(fields.gamemode),
    trackType: Number(fields.trackType),
    trackNum: Number(fields.trackNum),
    createdAt: Number(fields.createdAt)
  };
}

/** Milliseconds of run time from `from` to `to`, capped like one attempt. */
export function runDuration(from: number, to: number): number {
  return Math.min(Math.max(Math.round(to - from), 0), MAX_ATTEMPT_DURATION_MS);
}

/**
 * Stats for a run session that's finished (`finished`), or was restarted,
 * invalidated, or abandoned at `closedAt`.
 *
 * A finished run always counts as an attempt, however short.
 */
export function closedSessionDelta(
  session: SessionStatsState,
  closedAt: number,
  finished: boolean
): TrackStatsDelta {
  const duration = runDuration(session.createdAt, closedAt);
  return {
    mapID: session.mapID,
    gamemode: session.gamemode,
    trackType: session.trackType,
    trackNum: session.trackNum,
    attempts: finished || duration >= MIN_ATTEMPT_DURATION_MS ? 1 : 0,
    time: duration,
    completed: false
  };
}

//#region Buffer (de)serialization

/** Prefix of a track's fields in a user's Valkey stats buffer. */
export function bufferFieldPrefix(track: TrackKey): string {
  return `${track.mapID}:${track.gamemode}:${track.trackType}:${track.trackNum}:`;
}

/** Prefix of a map's fields in a user's Valkey stats buffer. */
export function mapBufferFieldPrefix(mapID: number): string {
  return `m:${mapID}:`;
}

/** A map's buffered run time, as read back from Valkey. */
export interface BufferedMapTime {
  mapID: number;
  /** Milliseconds */
  time: number;
}

/** A track's buffered stats, as read back from Valkey. */
export interface BufferedTrackStats extends TrackKey {
  attempts: number;
  time: number;
  completions: number;
  /** Buffered attempts as of the first completion in the buffer */
  firstCompletionAttempts: number | null;
  /** Buffered time as of the first completion in the buffer */
  firstCompletionTime: number | null;
  /** Wall clock ms of the first completion in the buffer */
  firstCompletionDate: number | null;
  /** Wall clock ms of the last change buffered for the track */
  lastPlayed: number;
}

const BUFFER_ATTRS = {
  a: 'attempts',
  t: 'time',
  c: 'completions',
  fa: 'firstCompletionAttempts',
  ft: 'firstCompletionTime',
  fd: 'firstCompletionDate',
  l: 'lastPlayed'
} as const;

/**
 * Parse a user's stats buffer hash (HGETALL result) into per-track stats and
 * per-map run time. Other fields (e.g. `_f`) are ignored.
 */
export function parseBuffer(hash: Record<string, string>): {
  tracks: BufferedTrackStats[];
  maps: BufferedMapTime[];
} {
  const tracks = new Map<string, BufferedTrackStats>();
  const maps = new Map<number, BufferedMapTime>();
  for (const [field, value] of Object.entries(hash)) {
    const parts = field.split(':');
    if (parts.length === 3 && parts[0] === 'm') {
      const mapID = Number(parts[1]);
      if (parts[2] === 't') maps.set(mapID, { mapID, time: Number(value) });
      continue;
    }
    if (parts.length !== 5) continue;
    const [mapID, gamemode, trackType, trackNum, attr] = parts;
    const key = BUFFER_ATTRS[attr as keyof typeof BUFFER_ATTRS];
    if (!key) continue;

    const prefix = parts.slice(0, 4).join(':');
    let track = tracks.get(prefix);
    if (!track) {
      track = {
        mapID: Number(mapID),
        gamemode: Number(gamemode),
        trackType: Number(trackType),
        trackNum: Number(trackNum),
        attempts: 0,
        time: 0,
        completions: 0,
        firstCompletionAttempts: null,
        firstCompletionTime: null,
        firstCompletionDate: null,
        lastPlayed: 0
      };
      tracks.set(prefix, track);
    }
    track[key] = Number(value);
  }
  return { tracks: [...tracks.values()], maps: [...maps.values()] };
}

//#endregion
