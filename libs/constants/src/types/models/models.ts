// Collection of models used throughout the codebase, as well as in Panorama.
//
// We don't use Prisma types anymore, since
// - Data exported from the backend often has small difference from how it's
//   stored in DB.
// - Prisma schemas *still* can't specific types for Json values.
// - Prisma types are absurdly complicated, and slow down the TypeScript
//   language server.
// - Fuck Prisma.

import type { Ban } from '../../enums/ban.enum';
import type { MapStatus } from '../../enums/map-status.enum';
import type { NotificationType } from '../../enums/notification-type.enum';
import type { DateString } from '../utils/datestring.type';
import type { Role } from '../../enums/role.enum';
import type { Flags } from '../utils/flags.type';
import type { ActivityType } from '../../enums/activity-type.enum';
import type { AdminActivityType } from '../../enums/admin-activity-type.enum';
import type { ReportType } from '../../enums/report-type.enum';
import type { ChatBanType } from '../../enums/chat-ban.enum';
import type { KillswitchType } from '../../enums/killswitch.enum';
import type { ReportCategory } from '../../enums/report-category.enum';
import type { SteamGame } from '../../enums/steam-game.enum';
import type { MapCreditType } from '../../enums/map-credit-type.enum';
import type { Gamemode } from '../../enums/gamemode.enum';
import type { TrackType } from '../../enums/track-type.enum';
import type {
  RunValidationReview,
  RunValidationStatus,
  RunValidatorVerdict
} from '../../enums/run-validation.enum';
import type { MapTag } from '../../enums/map-tag.enum';
import type { LeaderboardType } from '../../enums/leaderboard-type.enum';
import type { MapTestInviteState } from '../../enums/map-test-invite-state.enum';
import type { Vector, Vector2D } from '../utils/vector.type';
import type { Style } from '../../enums/style.enum';
import type { float, uint16, uint8, vec3 } from '../utils/numeric.type';
import type { MapSubmissionType } from '../../enums/map-submission-type.enum';

/* eslint @typescript-eslint/no-namespace: 0 */

//#region User

export interface User {
  id: number;
  steamID: string;
  alias: string;
  avatarURL: string;
  country: string | null;
  roles: Flags<Role>;
  bans: Flags<Ban>;
  createdAt: DateString;
  profile?: Profile;
  userStats?: UserStats;
  chatBans?: ActiveChatBan[];
}

export interface Profile {
  bio: string;
  socials: Socials;
}

export type Socials = {
  Discord?: string;
  Twitch?: string;
  YouTube?: string;
  Github?: string;
  Twitter?: string;
  Mastodon?: string;
  LinkedIn?: string;
  Instagram?: string;
  Spotify?: string;
  Patreon?: string;
  'Ko-fi'?: string;
  Paypal?: string;
};

export interface UserStats {
  cosXP: number;
  level: number;
  mapsCompleted: number;
  runsSubmitted: number;
  totalJumps: number;
  totalStrafes: number;
}

export interface Activity {
  id: number;
  userID: number;
  data: number;
  type: ActivityType;
  user?: User;
  createdAt: DateString;
  updatedAt: DateString;
}

export interface Follow {
  followedID: number;
  followeeID: number;
  notifyOn: Flags<ActivityType>;
  followed?: User;
  followee?: User;
  createdAt: DateString;
}

export interface FollowStatus {
  local?: Follow;
  target?: Follow;
}

export interface CreateFollows {
  targetUserIDs: number[];
}

export interface MapSummary {
  status: MapStatus;
  statusCount: number;
}

//#endregion
//#region Auth

export interface JWTResponseWeb {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface JWTResponseGame {
  token: string;
  length: number;
}

export interface RefreshToken {
  refreshToken: string;
}

//#endregion User
//#region Admin

export interface AdminActivity {
  id: number;
  comment: string | null;
  type: AdminActivityType;
  target: number;
  oldData: object;
  newData: object;
  userID: number;
  user?: User;
  createdAt: DateString;
}

export type Killswitches = Record<KillswitchType, boolean>;

//#endregion
//#region Reports

export interface Report {
  id: number;
  data: number;
  type: ReportType;
  category: ReportCategory;
  message: string;
  resolved: boolean;
  resolutionMessage?: string;
  submitterID: number | null;
  submitter?: User;
  resolverID: number | null;
  resolver?: User;
  targetUser?: User;
  targetMap?: MMap;
  targetRunValidation?: RunValidation;
  createdAt: DateString;
  updatedAt: DateString;
}

//#endregion
//#region Bans

export interface ChatBan {
  id: number;
  type: ChatBanType;
  expiresAt: DateString | null;
  reason: string | null;
  targetID: number;
  target?: User;
  issuerID: number | null;
  issuer?: User;
  reportID: number | null;
  report?: Report;
  createdAt: DateString;
  updatedAt: DateString;
}

export type ActiveChatBan = Pick<ChatBan, 'type' | 'expiresAt' | 'reason'>;

export interface PlayerChatBans {
  steamID: string;
  bans: Pick<ChatBan, 'type' | 'expiresAt'>[];
}

export interface PlayerChatBansList {
  players: PlayerChatBans[];
}

//#endregion
//#region Maps

export interface MMap {
  id: number;
  name: string;
  status: MapStatus;
  submitterID: number;
  createdAt: DateString;
  updatedAt: DateString;
  currentVersion: MapVersion;
  currentVersionID: string;
  versions: MapVersion[];
  info: MapInfo;
  submission: MapSubmission;
  submitter: User;
  images: MapImage[];
  thumbnail: MapImage;
  stats: MapStats;
  credits: MapCredit[];
  favorites: MapFavorite[];
  leaderboards: Leaderboard[];
  worldRecord: MapLeaderboardTime;
  personalBests?: MapLeaderboardTime[];
  testInvites?: MapTestInvite[];
  reviewStats?: MapReviewStats;
}

export interface MapLeaderboardTime {
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  time: number;
  /** Only set on {@link MMap.worldRecord} */
  steamID?: string;
}

export interface MapVersion {
  id: string;
  versionNum: number;
  submitterID: number;
  submitter?: User;
  changelog: string;
  zones: MapZones;
  bspHash: string;
  zoneHash: string;
  downloadURL: string;
  vmfDownloadURL?: string;
  createdAt: DateString;
}

export interface MapInfo {
  description: string;
  youtubeID: string;
  creationDate: DateString;
  approvedDate: DateString | null;
  requiredGames: SteamGame[];
}

export interface MapCredit {
  type: MapCreditType;
  description: string | null;
  userID: number;
  user?: User;
  mapID: number;
  map?: MMap;
}

export interface MapFavorite {
  id: number;
  userID: number;
  user?: User;
  mapID: number;
  map?: MMap;
  createdAt: DateString;
}

export interface MapImage {
  id: string;
  small: string;
  medium: string;
  large: string;
  xl: string;
}

export interface MapListVersion {
  approved: number;
  approvedURL: string;
  submissions: number;
  submissionsURL: string;
}

export interface MapNotify {
  notifyOn: ActivityType;
  mapID: number;
  userID: number;
  createdAt: DateString;
  updatedAt: DateString;
}

export interface MapPreSignedUrl {
  url: string;
}

export interface MapReview {
  id: number;
  mainText: string;
  comments: MapReviewComment[];
  numComments: number;
  suggestions: MapReviewSuggestion[];
  editHistory: MapReviewEdit[];
  map: MMap;
  mapID: number;
  reviewerID: number;
  reviewer?: User;
  images: string[];
  resolved: boolean | null;
  resolverID: number;
  resolver?: User;
  approves: boolean;
  createdAt: DateString;
  updatedAt: DateString;
}

export interface MapReviewStats {
  total: number;
  approvals: number;
  resolved: number;
  unresolved: number;
}

export interface MapReviewComment {
  id: number;
  reviewID: number;
  text: string;
  reviewerID?: number;
  reviewer?: User;
  userID: number;
  user?: User;
  createdAt: DateString;
  updatedAt: DateString;
}

export interface MapReviewEdit {
  mainText?: string;
  resolved?: boolean | null;
  editorID: number;
  date: DateString;
}

export interface MapReviewSuggestion {
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  tier?: number;
  gameplayRating?: number;
  tags?: MapTag[];
}

export interface MapStats {
  reviews: number;
  subscriptions: number;
  plays: number;
  favorites: number;
  completions: number;
  uniqueCompletions: number;
  timePlayed: number;
}

export interface MapSubmission {
  type: MapSubmissionType;
  suggestions: MapSubmissionSuggestion[];
  placeholders: MapSubmissionPlaceholder[];
  dates: MapSubmissionDate[];
  discordReviewThread: string | null;
}

export interface MapSubmissionApproval {
  trackType: TrackType;
  trackNum: number;
  gamemode: Gamemode;
  tier?: number; // Hidden leaderboards don't have tiers
  type: Exclude<LeaderboardType, LeaderboardType.IN_SUBMISSION>;
  tags?: MapTag[];
}

export interface MapSubmissionDate {
  id: number;
  status: MapStatus;
  date: DateString;
  userID: number | null;
  user?: User | null;
  submissionMapID: number;
  submission?: MapSubmission;
}

export interface MapSubmissionPlaceholder {
  alias: string;
  type: MapCreditType;
  description?: string;
}

export interface MapSubmissionSuggestion {
  trackType: TrackType;
  trackNum: number;
  gamemode: Gamemode;
  tier: number;
  type: LeaderboardType.RANKED | LeaderboardType.UNRANKED;
  comment?: string;
  tags?: MapTag[];
}

export interface MapTestInvite {
  mapID: number;
  userID: number;
  user?: User;
  state: MapTestInviteState;
  createdAt: DateString;
  updatedAt: DateString;
}

//#endregion
//#region Map Zones

export interface MapZones {
  formatVersion: number;
  dataTimestamp: number;
  maxVelocity?: number;
  tracks: MapTracks;
  globalRegions?: GlobalRegions;
}

export interface GlobalRegions {
  allowBhop?: Region[];
  overbounce?: Region[];
  cancel?: Region[];
}

export interface MapTracks {
  main?: MainTrack;
  bonuses?: BonusTrack[];
}

export interface MainTrack {
  zones: TrackZones;
  stagesEndAtStageStarts: boolean;
  bhopEnabled?: boolean;
}

export interface BonusTrack {
  zones?: TrackZones;
  /** Bitfield, value of 0 is functionality equivalent to being undefined */
  defragModifiers?: number;
  bhopEnabled?: boolean;
}

export interface TrackZones {
  segments: Segment[];
  end: Zone;
}

export interface Segment {
  checkpoints: Zone[];
  cancel?: Zone[];
  name?: string;
  limitStartGroundSpeed: boolean;
  checkpointsRequired: boolean;
  checkpointsOrdered: boolean;
}

export interface Zone {
  regions?: Region[];
  filtername?: string;
  filterNegated?: boolean;
}

export interface Region {
  points: Vector2D[];
  bottom: number;
  height: number;
  teleDestTargetname?: string;
  teleDestPos?: Vector;
  teleDestYaw?: number;
  safeHeight?: number;
}

//#endregion
//#region Runs

export interface Leaderboard {
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  tier: number | null;
  style: Style;
  type: LeaderboardType;
  tags: MapTag[];
  linear: boolean;
}

export interface LeaderboardStats {
  leaderboard: Leaderboard;
  totalRuns: number;
}

export interface MapCompletion {
  trackType: TrackType;
  trackNum: number;
  totalCompletions: number;
  /** Null if the user hasn't completed the track */
  rank: number | null;
}

export interface LeaderboardRun {
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  time: number;
  downloadURL: string;
  replayHash: string;
  flags: Style[];
  splits?: RunSplits.Splits;
  rank: number;
  // rankXP: number;
  userID: number;
  user?: User;
  mapID: number;
  map?: MMap;
  pastRunID: number;
  pastRun?: PastRun;
  leaderboard?: Leaderboard;
  createdAt: DateString;
}

export interface PastRun {
  id: number;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  time: number;
  flags: Style[];
  isPB: boolean;
  userID: number;
  user?: User;
  mapID: number;
  map?: MMap;
  leaderboardRun?: LeaderboardRun;
  createdAt: DateString;
}

export interface RunValidation {
  id: number;
  userID: number;
  user?: User;
  mapID: number;
  map?: MMap;
  mapVersionID: string | null;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  time: number;
  status: RunValidationStatus;
  code: string | null;
  reason: string | null;
  fileHash: string;
  replayHash: string;
  gameVersion: string;
  buildID: string;
  platform: number;
  tickCount: number;
  attempts: number;
  claimedBy: string | null;
  claimedAt: DateString | null;
  validatedAt: DateString | null;
  validatorBuild: string | null;
  validatorPlatform: number | null;
  ticksSimulated: number | null;
  playSeconds: number | null;
  review: RunValidationReview | null;
  replayDownloadURL?: string;
  createdAt: DateString;
}

/** What a validation worker gets when it takes a run validation. */
export interface RunValidationJob {
  id: number;
  fileHash: string;
  mapName: string;
  bspHash: string;
  bspDownloadURL: string;
  zoneHash: string;
  /** The zone file, byte for byte as zoneHash was taken of it. */
  zones: string;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  time: number;
  tickCount: number;
  gameVersion: string;
  buildID: string;
  platform: number;
  attempts: number;
}

export interface ClaimRunValidationJob {
  /** Name the worker goes by, for telling which worker holds a validation. */
  worker: string;
  platform: number;
  /** Game builds the worker holds. Any build when left out. */
  builds?: string[];
}

export interface RunValidationVerdict {
  worker: string;
  verdict: RunValidatorVerdict;
  code: string;
  reason: string;
  ticksSimulated: number;
  playSeconds: number;
  validatorBuild: string;
  validatorPlatform: number;
}

export interface RunSession {
  id: number;
  mapID: number;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  userID: number;
  createdAt: DateString;
}

/**
 * A game client's current Steam lobby, as reported over the game WebSocket.
 * `mapID`/`gamemode` are only set while the player is on a map.
 */
export interface LobbyStatus {
  lobbyID: string;
  isMapLobby: boolean;
  mapID?: number;
  gamemode?: Gamemode;
}

export interface MapLobbyPlayerCount {
  mapID: number;
  count: number;
}

export interface MapLobbyPlayerCounts {
  gamemode: Gamemode;
  counts: MapLobbyPlayerCount[];
}

export interface RunSessionTimestamp {
  id: number;
  majorNum: number;
  minorNum: number;
  time: number;
  sessionID: number;
  createdAt: DateString;
}

export namespace RunSplits {
  export interface Splits {
    trackStats: Stats;
    segments: Segment[];
  }

  export interface Segment {
    // Contains an entry for every subsegment the player has reached so far
    subsegments: Subsegment[];

    segmentStats: Stats;

    // This is velocity when effectively starting this segment (when *leaving* the
    // first zone)
    effectiveStartVelocity: vec3;

    // Whether this segment's checkpoints have a logical order. This lets split
    // comparison logic know if apparent gaps are due to skipped checkpoints
    // (align subsegments by minorNum) or are just unordered checkpoints (don't
    // align).
    checkpointsOrdered: boolean;
  }

  // A subsegment begins at the checkpoint zone with the specified minorNum (which
  // may be a Major Checkpoint zone, possibly the overall track start) and ends
  // when another checkpoint zone is activated (which may not be the next in
  // logical order if checkpoints can be skipped or done out of order).
  //
  // The very first subsegment of a run across all segments actually begins when
  // the run starts and so will have timeReached == 0.0. For all other
  // subsegments, timeReached has a meaningful value. Also note that for
  // subsegments after the first overall, stat tracking includes time spent within
  // its corresponding checkpoint zone.
  export interface Subsegment {
    minorNum: uint8;

    timeReached: float;

    // Velocity when triggering this checkpoint; note the difference between this
    // and Segment::effectiveStartVelocity
    velocityWhenReached: vec3;

    stats: Stats;
  }

  /** Stats for a whole run, or segment */
  export interface Stats {
    maxOverallSpeed: float;
    maxHorizontalSpeed: float;

    overallDistanceTravelled: float;
    horizontalDistanceTravelled: float;

    jumps: uint16;
    strafes: uint16;
  }
}

export interface XpGain {
  // rankXP: number;
  cosXP: {
    gainLvl: number;
    oldXP: number;
    gainXP: number;
  };
}

export interface CompletedRun {
  time: number;
  xp: XpGain;
  isNewWorldRecord: boolean;
  isNewPersonalBest: boolean;
  newPersonalBest?: LeaderboardRun;
  lastPersonalBest?: LeaderboardRun;
  worldRecord?: LeaderboardRun;
  totalRuns: number;
}

//#endregion
//#region Notifications

export type AbstractNotification<T = NotificationType> = {
  id: number;
  type: T;
  isRead: boolean;
  createdAt: DateString;
};

export type Notification =
  | AnnouncementNotification
  | WRAchievedNotification
  | MapStatusChangeNotification
  | MapTestingInviteNotification
  | MapReviewPostedNotification
  | MapReviewCommentPostedNotification;

export interface AnnouncementNotification extends AbstractNotification<NotificationType.ANNOUNCEMENT> {
  message: string;
}

export interface WRAchievedNotification extends AbstractNotification<NotificationType.WR_ACHIEVED> {
  // TODO fields that would be stored as json in db.
  // Take what's needed from a LeaderboardRun and create separate fields.
  map: MMap;
}

export interface MapStatusChangeNotification extends AbstractNotification<NotificationType.MAP_STATUS_CHANGE> {
  oldStatus: MapStatus;
  newStatus: MapStatus;
  map: MMap;
  changedBy: User;
}

export interface MapTestingInviteNotification extends AbstractNotification<NotificationType.MAP_TESTING_INVITE> {
  map: MMap;
  invitedBy: User;
}

export interface MapReviewPostedNotification extends AbstractNotification<NotificationType.MAP_REVIEW_POSTED> {
  map: MMap;
  review: MapReview;
  reviewer: User;
}

export interface MapReviewCommentPostedNotification extends AbstractNotification<NotificationType.MAP_REVIEW_COMMENT_POSTED> {
  map: MMap;
  review: MapReview;
  reviewComment: MapReviewComment;
  reviewCommenter: User;
}

//#endregion
//#region Misc

export interface TwitchStream {
  id: string;
  user_id: string;
  user_login: string;
  user_name: string;
  game_id: string;
  game_name: string;
  type: string;
  title: string;
  tags: string[];
  viewer_count: number;
  started_at: string;
  language: string;
  thumbnail_url: string;
  /** @deprecated */
  tag_ids: any[];
  is_mature: boolean;
}

export interface TwitchUser {
  id: string;
  login: string;
  display_name: string;
  type: string;
  broadcaster_type: string;
  description: string;
  profile_image_url: string;
  offline_image_url: string;
  /** @deprecated */
  view_count: number;
  email: string;
  created_at: string;
}

//#endregion
