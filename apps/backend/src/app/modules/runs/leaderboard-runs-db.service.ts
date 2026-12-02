import { Inject, Injectable } from '@nestjs/common';
import { LeaderboardRun, TypedSql, User } from '@momentum/db';
import {
  type Gamemode,
  type MapCompletion,
  type MapLeaderboardTime,
  type Style,
  type TrackType
} from '@momentum/constants';
import { EXTENDED_PRISMA_SERVICE } from '../database/db.constants';
import {
  ExtendedPrismaService,
  ExtendedPrismaServiceTransaction
} from '../database/prisma.extension';

export interface LeaderboardQuery {
  mapID: number;
  gamemode: Gamemode;
  trackType: TrackType;
  trackNum: number;
  style: Style;
  transaction?: ExtendedPrismaServiceTransaction;
}

/**
 * Service for fetching runs for a leaderboard.
 *
 * LeaderboardRun ranks are calculated on fetch using window functions, which
 * requires pure SQL queries. This should be used over using Prisma directly
 * whenever `rank`s are needed (practically always).
 */
@Injectable()
export class LeaderboardRunsDbService {
  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService
  ) {}

  async getRankedRuns<IncludeSplits extends boolean>(
    args: LeaderboardQuery & {
      skip?: number;
      take?: number | null;
      // Warning: only one of these at a time is supported. Could do more SQL
      // file variations but unneeded for now.
      steamIDs?: bigint[];
      userIDs?: number[];
      country?: string;
      includeSplits?: IncludeSplits;
    }
  ): Promise<
    ((IncludeSplits extends true
      ? LeaderboardRun
      : Omit<LeaderboardRun, 'splits'>) & { user: User })[]
  > {
    const skip = args.skip === undefined ? 0 : args.skip;
    const take = args.take === undefined ? 10 : args.take;

    let sql;
    if (args.steamIDs) {
      sql = TypedSql.getLeaderboardRunsFilterSteamIDs(
        args.mapID,
        args.gamemode,
        args.trackType,
        args.trackNum,
        args.style,
        args.steamIDs,
        skip,
        take
      );
    } else if (args.userIDs) {
      sql = TypedSql.getLeaderboardRunsFilterUserIDs(
        args.mapID,
        args.gamemode,
        args.trackType,
        args.trackNum,
        args.style,
        args.userIDs,
        skip,
        take
      );
    } else if (args.country) {
      sql = TypedSql.getLeaderboardRunsFilterCountry(
        args.mapID,
        args.gamemode,
        args.trackType,
        args.trackNum,
        args.style,
        args.country,
        skip,
        take
      );
    } else if (args.includeSplits) {
      sql = TypedSql.getLeaderboardRunsWithSplits(
        args.mapID,
        args.gamemode,
        args.trackType,
        args.trackNum,
        args.style,
        skip,
        take
      );
    } else {
      sql = TypedSql.getLeaderboardRuns(
        args.mapID,
        args.gamemode,
        args.trackType,
        args.trackNum,
        args.style,
        skip,
        take
      );
    }

    const rows: any[] = args.transaction
      ? await args.transaction.$queryRawTyped(sql)
      : await this.db.$queryRawTyped(sql);

    return rows.map(LeaderboardRunsDbService.mapRowToLeaderboardRun);
  }

  private static mapRowToLeaderboardRun(row: any): any {
    return {
      rank: row.rank,
      userID: row.userID,
      mapID: row.mapID,
      gamemode: row.gamemode,
      trackType: row.trackType,
      trackNum: row.trackNum,
      style: row.style,
      time: row.time,
      replayHash: row.replayHash,
      flags: row.flags,
      pastRunID: row.pastRunID,
      createdAt: row.createdAt,
      user: {
        id: row.user_id,
        steamID: row.user_steamID,
        alias: row.user_alias,
        avatar: row.user_avatar,
        country: row.user_country,
        roles: row.user_roles,
        bans: row.user_bans,
        createdAt: row.user_createdAt
      }
    };
  }

  /**
   * Get every track on a map for a gamemode + style, with its total completions
   * and the user's PB rank (null if not completed).
   */
  async getMapUserCompletions(args: {
    mapID: number;
    gamemode: Gamemode;
    style: Style;
    userID: number;
    transaction?: ExtendedPrismaServiceTransaction;
  }): Promise<MapCompletion[]> {
    const sql = TypedSql.getMapUserCompletions(
      args.mapID,
      args.gamemode,
      args.style,
      args.userID
    );

    const rows = args.transaction
      ? await args.transaction.$queryRawTyped(sql)
      : await this.db.$queryRawTyped(sql);

    return rows.map((row) => ({
      trackType: row.trackType as TrackType,
      trackNum: row.trackNum,
      totalCompletions: row.totalCompletions ?? 0,
      rank: row.rank
    }));
  }

  /**
   * Get the user's PB time on every leaderboard they've completed on a map.
   */
  async getMapUserPersonalBests(args: {
    mapID: number;
    userID: number;
    transaction?: ExtendedPrismaServiceTransaction;
  }): Promise<MapLeaderboardTime[]> {
    const db = args.transaction ?? this.db;
    return db.leaderboardRun.findMany({
      where: { mapID: args.mapID, userID: args.userID },
      select: {
        gamemode: true,
        trackType: true,
        trackNum: true,
        style: true,
        time: true
      }
    });
  }

  /**
   * Get the rank of a user's run on a specific leaderboard, or within a single
   * country on that leaderboard if `country` is given.
   */
  async getUserRank(
    args: LeaderboardQuery & { userID: number; country?: string }
  ): Promise<number | undefined> {
    const sql = args.country
      ? TypedSql.getLeaderboardRunCountryRank(
          args.mapID,
          args.gamemode,
          args.trackType,
          args.trackNum,
          args.style,
          args.country,
          args.userID
        )
      : TypedSql.getLeaderboardRunRank(
          args.mapID,
          args.gamemode,
          args.trackType,
          args.trackNum,
          args.style,
          args.userID
        );

    const runs = args.transaction
      ? await args.transaction.$queryRawTyped(sql)
      : await this.db.$queryRawTyped(sql);

    return runs?.[0]?.rank ?? undefined;
  }
}
