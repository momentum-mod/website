import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { LeaderboardRun, Prisma } from '@momentum/db';
import * as Bitflags from '@momentum/bitflags';
import {
  AdminActivityType,
  CreateChatBan,
  NotificationType,
  ReportType,
  Role,
  runPath,
  RunValidationReview,
  deletedRunPath
} from '@momentum/constants';
import { expandToIncludes, isEmpty } from '@momentum/util-fn';
import {
  AdminCreateChatBanDto,
  AdminDeleteRunDto,
  AdminGetChatBansQueryDto,
  AdminUpdateUserDto,
  ChatBanDto,
  DtoFactory,
  PagedResponseDto,
  ReportDto,
  UpdateChatBanDto,
  UpdateReportDto,
  UserDto
} from '../../dto';
import { EXTENDED_PRISMA_SERVICE } from '../database/db.constants';
import { ExtendedPrismaService } from '../database/prisma.extension';
import { AdminActivityService } from './admin-activity.service';
import { UsersService } from '../users/users.service';
import { AdminAnnouncementDto } from '../../dto/user/announcement.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { FileStoreService } from '../filestore/file-store.service';
import { BansService } from '../reports/bans.service';

@Injectable()
export class AdminService {
  constructor(
    @Inject(EXTENDED_PRISMA_SERVICE) private readonly db: ExtendedPrismaService,
    private readonly adminActivityService: AdminActivityService,
    private readonly usersService: UsersService,
    private readonly notificationsService: NotificationsService,
    private readonly fileStore: FileStoreService,
    private readonly bans: BansService
  ) {}

  async createPlaceholderUser(
    adminID: number,
    alias: string
  ): Promise<UserDto> {
    const placeholder = await this.db.user.create({
      data: {
        alias: alias,
        roles: Role.PLACEHOLDER
      }
    });
    await this.adminActivityService.create(
      adminID,
      AdminActivityType.USER_CREATE_PLACEHOLDER,
      placeholder.id,
      placeholder
    );

    return DtoFactory(UserDto, placeholder);
  }

  async mergeUsers(
    adminID: number,
    placeholderID: number,
    userID: number
  ): Promise<UserDto> {
    const placeholder = await this.db.user.findUnique({
      where: { id: placeholderID },
      include: { follows: true, followers: true }
    });

    if (placeholderID === userID) {
      throw new BadRequestException('Will not merge the same account');
    } else if (!placeholder) {
      throw new BadRequestException('Placeholder user not found');
    } else if (!Bitflags.has(placeholder.roles, Role.PLACEHOLDER)) {
      throw new BadRequestException(
        'Placeholder input is not a placeholder user'
      );
    }

    const user = await this.db.user.findUnique({
      where: { id: userID },
      include: { follows: true, followers: true }
    });

    if (!user) throw new BadRequestException('Merging user not found');

    return await this.db.$transaction(async (tx) => {
      // Update credits to point to new ID
      await tx.mapCredit.updateMany({
        where: { userID: placeholderID },
        data: { userID }
      });

      // Now follows, hardest part.
      // First edge case: delete the follow entry if the realUser is following
      // the placeholder (can't follow yourself)
      await tx.follow.deleteMany({
        where: { followedID: userID, followeeID: placeholderID }
      });

      // Update all the follows targeting the placeholder user
      for (const follow of placeholder.followers) {
        // We deleted the real user -> placeholder follow already but it can
        // still be in this array
        if (follow.followeeID === userID) continue;

        // Second edge case: user(s) is (are) following both placeholder and real user
        const overlappingFollow = await tx.follow.findUnique({
          where: {
            followeeID_followedID: {
              followeeID: follow.followeeID,
              followedID: userID
            }
          },
          include: { followed: true, followee: true }
        });

        if (overlappingFollow) {
          const mergedNotifies = Bitflags.add(
            overlappingFollow.notifyOn,
            follow.notifyOn
          );

          const earliestCreationDate = new Date(
            Math.min(
              overlappingFollow.createdAt.getTime(),
              follow.createdAt.getTime()
            )
          );

          await tx.follow.update({
            where: {
              followeeID_followedID: {
                followeeID: follow.followeeID,
                followedID: userID
              }
            },
            data: { notifyOn: mergedNotifies, createdAt: earliestCreationDate }
          });

          await tx.follow.delete({
            where: {
              followeeID_followedID: {
                followeeID: follow.followeeID,
                followedID: placeholderID
              }
            }
          });
        }
        // If they don't overlap, just move the followedID
        else {
          await tx.follow.update({
            where: {
              followeeID_followedID: {
                followeeID: follow.followeeID,
                followedID: placeholderID
              }
            },
            data: { followed: { connect: { id: userID } } }
          });
        }
      }

      // Finally, activities.
      await tx.activity.updateMany({
        where: { userID: placeholderID },
        data: { userID }
      });

      // Delete the placeholder
      await tx.user.delete({ where: { id: placeholderID } });

      // Fetch the merged user now everything's done
      const mergedUserDbResponse = await tx.user.findUnique({
        where: { id: userID }
      });

      await this.adminActivityService.create(
        adminID,
        AdminActivityType.USER_MERGE,
        userID,
        { user: mergedUserDbResponse, placeholder: null },
        { user, placeholder },
        undefined,
        tx
      );

      return DtoFactory(UserDto, mergedUserDbResponse);
    });
  }

  async updateUser(
    adminID: number,
    userID: number,
    update: AdminUpdateUserDto
  ) {
    if (isEmpty(update)) {
      throw new BadRequestException('Empty body');
    }

    const user = await this.db.user.findUnique({
      where: { id: userID },
      include: { profile: true }
    });

    if (!user) throw new NotFoundException('User not found');

    const updateInput: Prisma.UserUpdateInput = {};

    if (update.bans !== undefined && user.bans !== update.bans) {
      updateInput.bans = update.bans;
    }

    if (update.roles !== undefined && user.roles !== update.roles) {
      const admin = await this.db.user.findUnique({
        where: { id: adminID },
        select: { roles: true }
      });

      if (Bitflags.has(admin.roles, Role.MODERATOR)) {
        if (
          Bitflags.has(user.roles, Role.MODERATOR) ||
          Bitflags.has(user.roles, Role.ADMIN)
        ) {
          if (adminID !== userID) {
            throw new ForbiddenException(
              'Cannot update user with >= power to you'
            );
          } else {
            if (Bitflags.has(update.roles, Role.ADMIN))
              throw new ForbiddenException('Cannot add yourself as admin');
            if (!Bitflags.has(update.roles, Role.MODERATOR))
              throw new ForbiddenException(
                'Cannot remove yourself as moderator'
              );
          }
        }
        if (Bitflags.has(update.roles, Role.ADMIN))
          throw new ForbiddenException(
            'Moderators may not add other users as admin'
          );
        if (Bitflags.has(update.roles, Role.MODERATOR) && adminID !== userID)
          throw new ForbiddenException(
            'Moderators may not add other users as moderators'
          );
      } else if (Bitflags.has(user.roles, Role.ADMIN) && adminID !== userID)
        throw new ForbiddenException('Cannot update other admins');

      // Keep verified user-unique-name invariant.
      if (Bitflags.has(update.roles, Role.VERIFIED)) {
        const sameNameMatches = await this.db.user.findMany({
          where: { alias: update.alias ?? user.alias, NOT: { id: userID } },
          select: { roles: true }
        });
        if (
          sameNameMatches.some((user) =>
            Bitflags.has(user.roles, Role.VERIFIED)
          )
        ) {
          throw new ConflictException(
            'Cannot give user verified role since alias is already in use by another verified user'
          );
        }
      }

      // If all we make it through all these checks, finally we can update the flags
      updateInput.roles = update.roles;
    }

    if (updateInput.bans !== undefined || updateInput.roles !== undefined) {
      await this.db.user.update({
        where: { id: userID },
        data: updateInput
      });
    }

    // Check rest of fields not needed to be admin to update, separately.
    const updatedUser = await this.usersService.update(userID, update, true);

    await this.adminActivityService.create(
      adminID,
      AdminActivityType.USER_UPDATE,
      userID,
      updatedUser,
      user
    );
  }

  async deleteLeaderboardRun(
    body: AdminDeleteRunDto,
    adminID: number
  ): Promise<void> {
    const where = {
      userID_gamemode_style_mapID_trackType_trackNum: {
        userID: body.userID,
        gamemode: body.gamemode,
        style: body.style,
        mapID: body.mapID,
        trackType: body.trackType,
        trackNum: body.trackNum
      }
    };

    const run = await this.db.leaderboardRun.findUnique({
      where,
      // These clog up the adminactivity UI and probably not very useful.
      // Can be read from replay header if needed.
      omit: { splits: true },
      include: { mmap: true, user: true }
    });

    if (!run) {
      throw new NotFoundException('Run not found');
    }

    await this.db.leaderboardRun.delete({ where });

    await Promise.all([
      this.deleteRunFiles(run),
      this.adminActivityService.create(
        adminID,
        AdminActivityType.RUN_DELETED,
        run.userID,
        null,
        run,
        body.reason
      )
    ]);
  }

  async deleteUserRuns(
    userID: number,
    reason: string,
    adminID: number
  ): Promise<void> {
    const runs = await this.db.leaderboardRun.findMany({
      where: { userID }
    });

    if (runs.length === 0) {
      throw new NotFoundException('No runs found for user');
    }

    await this.db.leaderboardRun.deleteMany({
      where: { userID }
    });

    // Copy all replay files to the deleted-runs location with bounded
    // concurrency, then bulk-delete all sources in one request.
    const copies = runs.map((run) => ({
      fromKey: runPath(run.replayHash),
      toKey: deletedRunPath(
        `${run.userID}-${run.mapID}-${run.gamemode}-${run.trackType}-${run.trackNum}-${run.style}`
      )
    }));

    await Promise.all([
      this.fileStore
        .copyFiles(copies)
        .then(() =>
          this.fileStore.deleteFiles(copies.map(({ fromKey }) => fromKey))
        ),
      this.adminActivityService.create(
        adminID,
        AdminActivityType.RUNS_PURGED,
        userID,
        null,
        null,
        reason
      )
    ]);
  }

  private async deleteRunFiles(
    run: Omit<LeaderboardRun, 'splits'>
  ): Promise<void> {
    const sourcePath = runPath(run.replayHash);
    const destPath = deletedRunPath(
      `${run.userID}-${run.mapID}-${run.gamemode}-${run.trackType}-${run.trackNum}-${run.style}`
    );

    await this.fileStore.copyFile(sourcePath, destPath);
    await this.fileStore.deleteFile(sourcePath);
  }

  async getReports(
    skip?: number,
    take?: number,
    expand?: string[],
    resolved?: boolean
  ) {
    const [reports, count] = await this.db.report.findManyAndCount({
      where: { resolved },
      include: expandToIncludes(expand, { without: ['target'] }),
      orderBy: { createdAt: 'desc' },
      skip,
      take
    });

    if (!expand?.includes('target'))
      return new PagedResponseDto(ReportDto, [reports, count]);

    // `data` points into a different table depending on `type`, so there's no
    // relation Prisma can include.
    const isUserReport = (type: number) =>
      type === ReportType.USER_PROFILE_REPORT ||
      type === ReportType.PLAYER_REPORT;
    const userIDs = reports
      .filter(({ type }) => isUserReport(type))
      .map(({ data }) => Number(data));
    const mapIDs = reports
      .filter(({ type }) => type === ReportType.MAP_REPORT)
      .map(({ data }) => Number(data));

    const validationIDs = reports
      .filter(({ type }) => type === ReportType.RUN_VALIDATION_REPORT)
      .map(({ data }) => data);

    const [users, maps, validations] = await Promise.all([
      this.db.user.findMany({ where: { id: { in: userIDs } } }),
      this.db.mMap.findMany({ where: { id: { in: mapIDs } } }),
      this.db.runValidation.findMany({
        where: { id: { in: validationIDs } },
        include: { user: true, mmap: true }
      })
    ]);
    const usersByID = new Map(users.map((user) => [user.id, user]));
    const mapsByID = new Map(maps.map((map) => [map.id, map]));
    const validationsByID = new Map(
      validations.map((validation) => [validation.id, validation])
    );

    return new PagedResponseDto(ReportDto, [
      reports.map((report) => ({
        ...report,
        targetUser: isUserReport(report.type)
          ? usersByID.get(Number(report.data))
          : undefined,
        targetMap:
          report.type === ReportType.MAP_REPORT
            ? mapsByID.get(Number(report.data))
            : undefined,
        targetRunValidation:
          report.type === ReportType.RUN_VALIDATION_REPORT
            ? validationsByID.get(report.data)
            : undefined
      })),
      count
    ]);
  }

  async updateReport(
    userID: number,
    reportID: number,
    reportDto: UpdateReportDto
  ) {
    const report = await this.db.report.findUnique({
      where: { id: reportID }
    });

    if (!report) throw new NotFoundException('Report not found');

    const issuingBans = (reportDto.chatBans?.length ?? 0) > 0;
    if (issuingBans) {
      if (report.type !== ReportType.PLAYER_REPORT)
        throw new BadRequestException(
          'Chat/voice bans can only be issued from a player report'
        );
      if (!reportDto.resolved)
        throw new BadRequestException(
          'Chat/voice bans can only be issued when resolving a report'
        );
    }

    const isValidationReport = report.type === ReportType.RUN_VALIDATION_REPORT;
    if (reportDto.runValidationReview !== undefined && !isValidationReport)
      throw new BadRequestException(
        'Only a run validation report takes a run validation review'
      );
    if (
      isValidationReport &&
      reportDto.resolved !== (reportDto.runValidationReview !== undefined)
    )
      throw new BadRequestException(
        'A run validation report is resolved with a run validation review, and only then takes one'
      );

    let activity = AdminActivityType.REPORT_UPDATE;

    const data: Prisma.ReportUpdateInput = {
      resolved: reportDto.resolved,
      resolutionMessage: reportDto.resolutionMessage
    };
    if (reportDto.resolved) {
      activity = AdminActivityType.REPORT_RESOLVE;
      data.resolver = { connect: { id: userID } };
    }

    const updatedReport = await this.db.report.update({
      where: {
        id: reportID
      },
      data
    });

    await this.adminActivityService.create(
      userID,
      activity,
      reportID,
      updatedReport,
      report
    );

    if (isValidationReport)
      await this.reviewRunValidation(
        userID,
        report.data,
        reportDto.runValidationReview ?? null,
        reportDto.resolutionMessage
      );

    if (issuingBans) {
      // For a player report, `data` is the reported user's ID.
      const targetID = Number(report.data);
      for (const ban of reportDto.chatBans!) {
        await this.issueChatBan(userID, targetID, ban, reportID);
      }

      await this.bans.broadcastPlayerBans(targetID);
    }
  }

  private async reviewRunValidation(
    adminID: number,
    validationID: bigint,
    review: RunValidationReview | null,
    reason?: string
  ): Promise<void> {
    const validation = await this.db.runValidation.findUnique({
      where: { id: validationID }
    });
    if (!validation) return;

    await this.db.runValidation.update({
      where: { id: validationID },
      data: { review }
    });
    if (review !== RunValidationReview.CHEATED) return;

    // Only the run that was validated: the player may have beaten it since
    const runs = await this.db.leaderboardRun.findMany({
      where: {
        userID: validation.userID,
        mapID: validation.mapID,
        gamemode: validation.gamemode,
        trackType: validation.trackType,
        trackNum: validation.trackNum,
        replayHash: validation.replayHash
      },
      select: { style: true }
    });

    for (const { style } of runs)
      await this.deleteLeaderboardRun(
        {
          userID: validation.userID,
          mapID: validation.mapID,
          gamemode: validation.gamemode,
          trackType: validation.trackType,
          trackNum: validation.trackNum,
          style,
          reason
        },
        adminID
      );
  }

  async createChatBan(
    adminID: number,
    dto: AdminCreateChatBanDto
  ): Promise<ChatBanDto> {
    const target = await this.db.user.findUnique({
      where: { id: dto.targetID },
      select: { id: true }
    });

    if (!target) throw new NotFoundException('User not found');

    const created = await this.issueChatBan(adminID, dto.targetID, dto);

    await this.bans.broadcastPlayerBans(dto.targetID);

    return DtoFactory(ChatBanDto, created);
  }

  /** Doesn't broadcast the change, so several bans can be sent as one update. */
  private async issueChatBan(
    adminID: number,
    targetID: number,
    ban: CreateChatBan,
    reportID?: number
  ) {
    const created = await this.db.chatBan.create({
      data: {
        type: ban.type,
        expiresAt: ban.expiresAt ?? null,
        reason: ban.reason ?? null,
        target: { connect: { id: targetID } },
        issuer: { connect: { id: adminID } },
        ...(reportID !== undefined
          ? { report: { connect: { id: reportID } } }
          : {})
      }
    });

    await this.adminActivityService.create(
      adminID,
      AdminActivityType.CHAT_BAN_CREATE,
      created.id,
      created
    );

    return created;
  }

  async getChatBans(query: AdminGetChatBansQueryDto) {
    const where: Prisma.ChatBanWhereInput = {};

    if (query.targetID !== undefined) where.targetID = query.targetID;

    // Only active (unexpired) bans unless expired ones are explicitly requested.
    if (!query.includeExpired)
      where.OR = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];

    const dbResponse = await this.db.chatBan.findManyAndCount({
      where,
      include: expandToIncludes(query.expand),
      orderBy: { createdAt: 'desc' },
      skip: query.skip,
      take: query.take
    });

    return new PagedResponseDto(ChatBanDto, dbResponse);
  }

  async updateChatBan(
    adminID: number,
    banID: number,
    dto: UpdateChatBanDto
  ): Promise<void> {
    const ban = await this.db.chatBan.findUnique({ where: { id: banID } });

    if (!ban) throw new NotFoundException('Ban not found');

    const updated = await this.db.chatBan.update({
      where: { id: banID },
      data: { expiresAt: dto.expiresAt, reason: dto.reason }
    });

    await this.adminActivityService.create(
      adminID,
      AdminActivityType.CHAT_BAN_UPDATE,
      banID,
      updated,
      ban
    );

    await this.bans.broadcastPlayerBans(ban.targetID);
  }

  async revokeChatBan(adminID: number, banID: number): Promise<void> {
    const ban = await this.db.chatBan.findUnique({ where: { id: banID } });

    if (!ban) throw new NotFoundException('Ban not found');

    await this.db.chatBan.delete({ where: { id: banID } });

    await this.adminActivityService.create(
      adminID,
      AdminActivityType.CHAT_BAN_REVOKE,
      banID,
      null,
      ban
    );

    await this.bans.broadcastPlayerBans(ban.targetID);
  }

  async createAdminAnnouncement(
    userID: number,
    announcement: AdminAnnouncementDto
  ) {
    const allUserIDs = await this.db.user
      .findMany({ select: { id: true } })
      .then((users) => users.map((obj) => obj.id));

    await this.notificationsService.sendNotifications(
      {
        data: allUserIDs.map((notifiedUserID) => ({
          type: NotificationType.ANNOUNCEMENT,
          json: { message: announcement.message },
          notifiedUserID,
          userID
        }))
      },
      this.db
    );
  }
}
