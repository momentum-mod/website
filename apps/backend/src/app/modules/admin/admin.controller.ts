import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags
} from '@nestjs/swagger';
import { Role as RolesEnum, Killswitches } from '@momentum/constants';
import { RolesGuard } from '../auth/roles.guard';
import { NonGameAuthGuard } from '../auth/jwt/game.guard';
import { LoggedInUser, Roles } from '../../decorators';
import { MapsService } from '../maps/maps.service';
import { KillswitchService } from '../killswitch/killswitch.service';
import { UsersService } from '../users/users.service';
import {
  AdminActivityDto,
  AdminCreateChatBanDto,
  AdminDeleteAllRunsDto,
  AdminDeleteRunDto,
  AdminGetAdminActivitiesQueryDto,
  AdminGetChatBansQueryDto,
  AdminGetReportsQueryDto,
  AdminUpdateMapReviewDto,
  AdminUpdateUserDto,
  ApiOkPagedResponse,
  ChatBanDto,
  CreateMapVersionDto,
  CreateUserDto,
  MapDto,
  MapReviewDto,
  MapsGetAllAdminQueryDto,
  MergeUserDto,
  PagedResponseDto,
  ReportDto,
  RunValidationDto,
  RunValidationsGetAllQueryDto,
  UpdateChatBanDto,
  UpdateMapDto,
  UpdateReportDto,
  UserDto
} from '../../dto';
import {
  ParseFilesPipe,
  ParseInt32SafePipe,
  ParseIntSafePipe
} from '../../pipes';
import { AdminService } from './admin.service';
import { RunValidationService } from '../run-validation/run-validation.service';
import { AdminActivityService } from './admin-activity.service';
import { MapReviewService } from '../map-review/map-review.service';
import { AdminAnnouncementDto } from '../../dto/user/announcement.dto';
import {
  FileFieldsInterceptor,
  UploadedMultipartFile
} from '@nestjs/platform-fastify/multipart';
import { FormDataJsonInterceptor } from '../../interceptors/form-data-json.interceptor';
import { Config } from '../../config';

@Controller('admin')
@UseGuards(RolesGuard)
@UseGuards(NonGameAuthGuard)
@Roles(RolesEnum.ADMIN)
@ApiTags('Admin')
@ApiBearerAuth()
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly mapsService: MapsService,
    private readonly mapReviewService: MapReviewService,
    private readonly usersService: UsersService,
    private readonly adminActivityService: AdminActivityService,
    private readonly killswitchService: KillswitchService,
    private readonly runValidationService: RunValidationService
  ) {}

  @Post('/users')
  @ApiBody({
    type: CreateUserDto,
    description: 'The alias of the placeholder user',
    required: true
  })
  @ApiOperation({ summary: 'Create a placeholder user' })
  @ApiOkResponse({ type: UserDto, description: 'The newly created user' })
  createPlaceholderUser(
    @LoggedInUser('id') adminID: number,
    @Body() body: CreateUserDto
  ): Promise<UserDto> {
    return this.adminService.createPlaceholderUser(adminID, body.alias);
  }

  @Post('/users/merge')
  @ApiBody({
    type: MergeUserDto,
    description: 'DTO of IDs of the placeholder user and the actual user',
    required: true
  })
  @ApiOperation({
    summary:
      'Create a placeholder user, used when a placeholder should be merged with a real user, generally mappers.'
  })
  @ApiOkResponse({ type: UserDto, description: 'The merged user' })
  @ApiNotFoundResponse({
    description: 'If either ID does not correspond to a user'
  })
  @ApiBadRequestResponse({
    description: 'If the placeholder ID is not a placeholder'
  })
  mergeUsers(
    @LoggedInUser('id') adminID: number,
    @Body() body: MergeUserDto
  ): Promise<UserDto> {
    return this.adminService.mergeUsers(
      adminID,
      body.placeholderID,
      body.userID
    );
  }

  @Patch('/users/:userID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Update the target user's data" })
  @ApiParam({
    name: 'userID',
    type: Number,
    description: 'ID of the user to update',
    required: true
  })
  @ApiBody({
    type: AdminUpdateUserDto,
    description: 'The data to update on the user',
    required: true
  })
  @ApiNoContentResponse({ description: 'The user was updated successfully' })
  @ApiBadRequestResponse({ description: 'Invalid user update data' })
  updateUser(
    @LoggedInUser('id') adminID: number,
    @Param('userID', ParseInt32SafePipe) userID: number,
    @Body() body: AdminUpdateUserDto
  ) {
    return this.adminService.updateUser(adminID, userID, body);
  }

  @Delete('/users/:userID')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the target user' })
  @ApiParam({
    name: 'userID',
    type: Number,
    description: 'ID of the user to delete',
    required: true
  })
  @ApiNoContentResponse({ description: 'The user was deleted successfully' })
  deleteUser(
    @LoggedInUser('id') adminID: number,
    @Param('userID', ParseInt32SafePipe) userID: number
  ) {
    return this.usersService.delete(userID, adminID);
  }

  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @Get('/maps')
  @ApiOperation({
    description:
      'Retrieve a paginated list of approved maps with extra admin filtration'
  })
  @ApiOkPagedResponse(MapDto, { description: 'Paginated list of maps' })
  @ApiBadRequestResponse({ description: 'Invalid query data' })
  getMaps(
    @LoggedInUser('id') userID: number,
    @Query() query: MapsGetAllAdminQueryDto
  ): Promise<PagedResponseDto<MapDto>> {
    return this.mapsService.getAll(query, userID);
  }

  @Patch('/maps/:mapID')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(RolesEnum.REVIEWER, RolesEnum.MODERATOR, RolesEnum.ADMIN)
  @ApiOperation({ summary: "Update a map's data / change its status" })
  @ApiParam({
    name: 'mapID',
    type: Number,
    description: 'ID of the map to update',
    required: true
  })
  @ApiBody({ type: UpdateMapDto, required: true })
  @ApiNoContentResponse({ description: 'The map was updated successfully' })
  @ApiBadRequestResponse({ description: 'Invalid map update data' })
  updateMap(
    @Param('mapID', ParseInt32SafePipe) mapID: number,
    @LoggedInUser('id') userID: number,
    @Body() body: UpdateMapDto
  ) {
    return this.mapsService.update(mapID, userID, body);
  }

  @Post('/maps/:mapID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR, RolesEnum.REVIEWER)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Submits an updated map version.' +
      " This may generate new leaderboards, which uses the submission's suggestions, " +
      'if those are being changed by the user, be sure to send the /:id PATCH first!'
  })
  @ApiBody({
    type: CreateMapVersionDto,
    required: true
  })
  @ApiOkResponse({ type: MapDto, description: 'Map with new version attached' })
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'vmfs', maxCount: 40 }]),
    FormDataJsonInterceptor('data')
  )
  submitMapVersion(
    @Param('mapID', ParseInt32SafePipe) mapID: number,
    @Body('data') data: CreateMapVersionDto,
    @UploadedFiles(
      new ParseFilesPipe(
        new ParseFilePipe({
          validators: [
            new MaxFileSizeValidator({ maxSize: Config.limits.vmfSize })
          ]
        })
      )
    )
    files: { vmfs: UploadedMultipartFile[] },
    @LoggedInUser('id') userID: number
  ): Promise<MapDto> {
    return this.mapsService.submitMapVersion(mapID, data, userID, files.vmfs);
  }

  @Delete('/maps/:mapID')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disables a map and deletes any files' })
  @ApiParam({
    name: 'mapID',
    type: Number,
    description: 'ID of the map to delete',
    required: true
  })
  deleteMap(
    @Param('mapID', ParseInt32SafePipe) mapID: number,
    @LoggedInUser('id') userID: number
  ) {
    return this.mapsService.delete(mapID, userID, true);
  }

  @Post('/delete-run')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteLeaderboardRun(
    @Body() body: AdminDeleteRunDto,
    @LoggedInUser('id') adminID: number
  ): Promise<void> {
    await this.adminService.deleteLeaderboardRun(body, adminID);
  }

  @Post('/delete-runs/:userID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteUserRuns(
    @Param('userID', ParseInt32SafePipe) userID: number,
    @Body() { reason }: AdminDeleteAllRunsDto,
    @LoggedInUser('id') adminID: number
  ): Promise<void> {
    await this.adminService.deleteUserRuns(userID, reason, adminID);
  }

  @Get('/run-validations')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({
    description:
      "Retrieve a list of run validations, the validator's verdicts on runs, newest first"
  })
  @ApiOkPagedResponse(RunValidationDto, {
    description: 'Paginated list of run validations'
  })
  @ApiBadRequestResponse({ description: 'Invalid query data' })
  getRunValidations(
    @Query() query: RunValidationsGetAllQueryDto
  ): Promise<PagedResponseDto<RunValidationDto>> {
    return this.runValidationService.getAll(query);
  }

  @Get('/run-validations/:validationID/file')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @Header('Content-Type', 'application/octet-stream')
  @ApiOperation({
    description: 'Download the validation file of a run validation'
  })
  @ApiParam({ name: 'validationID', type: Number, required: true })
  @ApiOkResponse({ description: 'The validation file' })
  @ApiNotFoundResponse({ description: 'No such validation, or its file' })
  async getRunValidationFile(
    @Param('validationID', ParseIntSafePipe) validationID: number
  ): Promise<StreamableFile> {
    return new StreamableFile(
      await this.runValidationService.getFile(validationID)
    );
  }

  @Get('/runs/:runID/validation-file')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @Header('Content-Type', 'application/octet-stream')
  @ApiOperation({
    description: 'Download the validation file that was sent with a run'
  })
  @ApiParam({ name: 'runID', type: Number, required: true })
  @ApiOkResponse({ description: 'The validation file' })
  @ApiNotFoundResponse({
    description: 'No such run, or it has no validation file'
  })
  async getPastRunValidationFile(
    @Param('runID', ParseIntSafePipe) runID: number
  ): Promise<StreamableFile> {
    return new StreamableFile(
      await this.runValidationService.getPastRunFile(runID)
    );
  }

  @Get('/reports')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({ description: 'Retrieve a list of reports' })
  @ApiOkPagedResponse(ReportDto, {
    description: 'Paginated list of reports'
  })
  @ApiBadRequestResponse({ description: 'Invalid query data' })
  getReports(
    @Query() query: AdminGetReportsQueryDto
  ): Promise<PagedResponseDto<ReportDto>> {
    return this.adminService.getReports(
      query.skip,
      query.take,
      query.expand,
      query.resolved
    );
  }

  @Patch('/reports/:reportID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Update the target report' })
  @ApiParam({
    name: 'reportID',
    type: Number,
    description: 'ID of the report to update',
    required: true
  })
  @ApiBody({
    type: UpdateReportDto,
    description: 'The updated resolution message and status',
    required: true
  })
  @ApiNoContentResponse({ description: 'The report was updated successfully' })
  updateReport(
    @LoggedInUser('id') userID: number,
    @Param('reportID', ParseInt32SafePipe) reportID: number,
    @Body() body: UpdateReportDto
  ) {
    return this.adminService.updateReport(userID, reportID, body);
  }

  @Get('/chat-bans')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({ description: 'Retrieve a list of chat/voice bans' })
  @ApiOkPagedResponse(ChatBanDto, {
    description: 'Paginated list of chat/voice bans'
  })
  @ApiBadRequestResponse({ description: 'Invalid query data' })
  getChatBans(
    @Query() query: AdminGetChatBansQueryDto
  ): Promise<PagedResponseDto<ChatBanDto>> {
    return this.adminService.getChatBans(query);
  }

  @Post('/chat-bans')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({
    summary: 'Issue a chat/voice ban, without it coming from a report'
  })
  @ApiBody({ type: AdminCreateChatBanDto, required: true })
  @ApiCreatedResponse({ type: ChatBanDto, description: 'The issued ban' })
  @ApiNotFoundResponse({ description: 'Target user not found' })
  createChatBan(
    @LoggedInUser('id') userID: number,
    @Body() body: AdminCreateChatBanDto
  ): Promise<ChatBanDto> {
    return this.adminService.createChatBan(userID, body);
  }

  @Patch('/chat-bans/:banID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Update a chat/voice ban, e.g. to change its expiration'
  })
  @ApiParam({
    name: 'banID',
    type: Number,
    description: 'ID of the ban to update',
    required: true
  })
  @ApiBody({ type: UpdateChatBanDto, required: true })
  @ApiNoContentResponse({ description: 'The ban was updated successfully' })
  updateChatBan(
    @LoggedInUser('id') userID: number,
    @Param('banID', ParseInt32SafePipe) banID: number,
    @Body() body: UpdateChatBanDto
  ) {
    return this.adminService.updateChatBan(userID, banID, body);
  }

  @Delete('/chat-bans/:banID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke (delete) a chat/voice ban' })
  @ApiParam({
    name: 'banID',
    type: Number,
    description: 'ID of the ban to revoke',
    required: true
  })
  @ApiNoContentResponse({ description: 'The ban was revoked successfully' })
  revokeChatBan(
    @LoggedInUser('id') userID: number,
    @Param('banID', ParseInt32SafePipe) banID: number
  ) {
    return this.adminService.revokeChatBan(userID, banID);
  }

  @Patch('/map-review/:reviewID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR, RolesEnum.REVIEWER)
  @ApiOperation({ summary: 'Resolve or unresolve a map review' })
  @ApiOkResponse({ type: MapReviewDto, description: 'The updated review' })
  @ApiNotFoundResponse({ description: 'Map not found' })
  @ApiNotFoundResponse({ description: 'Review not found' })
  @ApiBody({ type: AdminUpdateMapReviewDto, required: true })
  updateMapReview(
    @Body() body: AdminUpdateMapReviewDto,
    @Param('reviewID', ParseInt32SafePipe) reviewID: number,
    @LoggedInUser('id') userID: number
  ): Promise<MapReviewDto> {
    return this.mapReviewService.updateReviewAsReviewer(reviewID, userID, body);
  }

  @Delete('/map-review/:reviewID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a map review' })
  @ApiNoContentResponse({ description: 'Review deleted successfully' })
  @ApiNotFoundResponse({ description: 'Review not found' })
  deleteMapReview(
    @Param('reviewID', ParseInt32SafePipe) reviewID: number,
    @LoggedInUser('id') userID: number
  ): Promise<void> {
    return this.mapReviewService.deleteReview(reviewID, userID, true);
  }

  @Get('/activities')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({
    description: 'Get list of all admin activities'
  })
  @ApiOkResponse({
    type: AdminActivityDto,
    description: 'List of admin activities'
  })
  getAllAdminActivities(
    @Query() query: AdminGetAdminActivitiesQueryDto
  ): Promise<PagedResponseDto<AdminActivityDto>> {
    return this.adminActivityService.getList(
      undefined,
      query.skip,
      query.take,
      query.filter
    );
  }

  @Get('/activities/:userID')
  @Roles(RolesEnum.ADMIN, RolesEnum.MODERATOR)
  @ApiOperation({
    description: 'Get list of admin activities'
  })
  @ApiOkResponse({
    type: AdminActivityDto,
    description: 'List of admin activities'
  })
  @ApiBadRequestResponse({
    description: 'Requested user is neither admin nor moderator'
  })
  getAdminActivities(
    @Param('userID', ParseInt32SafePipe) userID: number,
    @Query() query: AdminGetAdminActivitiesQueryDto
  ): Promise<PagedResponseDto<AdminActivityDto>> {
    return this.adminActivityService.getList(
      userID,
      query.skip,
      query.take,
      query.filter
    );
  }

  @Patch('/killswitch')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Update active killswitches' })
  @ApiNoContentResponse({
    description: 'The switches were updated successfully'
  })
  @ApiBadRequestResponse({ description: 'Invalid switches type' })
  @ApiBody({
    type: Object,
    description: 'Object of type Record<KillswitchType, boolean>',
    required: true
  })
  async updateKillSwitch(@Body() switches: Killswitches): Promise<void> {
    await this.killswitchService.updateKillswitches(switches);
  }

  @Get('/killswitch')
  @ApiOperation({ summary: 'Gets currently stored killswitches' })
  @ApiNoContentResponse({
    description: 'Found switches'
  })
  @ApiBadRequestResponse({ description: 'Invalid switches type' })
  getKillSwitches(): Promise<Killswitches> {
    return this.killswitchService.getKillSwitches();
  }

  @Post('/announcement')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Make an announcement to all users' })
  @ApiCreatedResponse({ description: 'Successfully send out an announcement' })
  @ApiBody({ type: AdminAnnouncementDto, required: true })
  createAdminAnnouncement(
    @Body() body: AdminAnnouncementDto,
    @LoggedInUser('id') userID: number
  ): Promise<void> {
    return this.adminService.createAdminAnnouncement(userID, body);
  }
}
