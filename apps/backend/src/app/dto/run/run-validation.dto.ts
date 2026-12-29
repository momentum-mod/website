import {
  ClaimRunValidationJob,
  DateString,
  Gamemode,
  RunValidation,
  RunValidationJob,
  RunValidationReview,
  RunValidationStatus,
  RunValidationVerdict,
  RunValidatorVerdict,
  runPath,
  Style,
  TrackType
} from '@momentum/constants';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Exclude, Expose, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsHash,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  MinLength
} from 'class-validator';
import {
  CreatedAtProperty,
  EnumProperty,
  EnumQueryProperty,
  IdProperty,
  IntQueryProperty,
  NestedProperty,
  StringIdProperty
} from '../decorators';
import { MapDto } from '../map/map.dto';
import { UserDto } from '../user/user.dto';
import { PagedQueryDto } from '../queries/pagination.dto';
import { Config } from '../../config';

const CDN_URL = Config.runStorage.bucketName
  ? Config.url.runCdn
  : Config.url.cdn;

export class RunValidationDto implements RunValidation {
  @IdProperty({ bigint: true })
  readonly id: number;

  @IdProperty()
  readonly userID: number;

  @NestedProperty(UserDto, { required: false, lazy: true })
  readonly user?: UserDto;

  @IdProperty()
  readonly mapID: number;

  @NestedProperty(MapDto, { required: false, lazy: true })
  @Expose()
  get map(): MapDto | undefined {
    return this.mmap && plainToInstance(MapDto, this.mmap);
  }

  @Exclude()
  readonly mmap?: MapDto;

  @StringIdProperty({
    uuid: true,
    required: false,
    description:
      'The map version the run was made on, null if the map has none with the hashes in the validation file'
  })
  readonly mapVersionID: string | null;

  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType)
  readonly trackType: TrackType;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  readonly trackNum: number;

  @EnumProperty(Style, { description: 'The style the run was played in' })
  readonly style: Style;

  @ApiProperty({ type: Number, description: 'The time of the run' })
  @IsNumber()
  readonly time: number;

  @EnumProperty(RunValidationStatus)
  readonly status: RunValidationStatus;

  @ApiPropertyOptional({
    type: String,
    description: "The validator's short name for the cause of the status"
  })
  @IsOptional()
  @IsString()
  readonly code: string | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  readonly reason: string | null;

  @ApiProperty({ type: String, description: 'SHA1 of the validation file' })
  @IsHash('sha1')
  readonly fileHash: string;

  @ApiProperty({
    type: String,
    description: 'SHA1 of the replay the validation file came with'
  })
  @IsHash('sha1')
  readonly replayHash: string;

  @ApiProperty({
    type: String,
    description:
      'URL of the replay in S3 storage. Gone once the run is deleted.'
  })
  @Expose()
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  get replayDownloadURL() {
    return `${CDN_URL}/${runPath(this.replayHash)}`;
  }

  @ApiProperty({ type: String, description: 'Game version the run is of' })
  @IsString()
  readonly gameVersion: string;

  @ApiProperty({
    type: String,
    description: 'Commit that the game the run is of was built from'
  })
  @IsString()
  readonly buildID: string;

  @ApiProperty({ type: Number, description: 'Platform the run was made on' })
  @IsInt()
  readonly platform: number;

  @ApiProperty({ type: Number, description: 'Ticks in the validation file' })
  @IsInt()
  readonly tickCount: number;

  @ApiProperty({
    type: Number,
    description: 'Times the validation was handed to a worker'
  })
  @IsInt()
  readonly attempts: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  readonly claimedBy: string | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsDateString()
  readonly claimedAt: DateString | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsDateString()
  readonly validatedAt: DateString | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  readonly validatorBuild: string | null;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  readonly validatorPlatform: number | null;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  readonly ticksSimulated: number | null;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsNumber()
  readonly playSeconds: number | null;

  @EnumProperty(RunValidationReview, {
    required: false,
    description: 'What a moderator made of the validation, if it failed'
  })
  readonly review: RunValidationReview | null;

  @CreatedAtProperty()
  readonly createdAt: DateString;
}

export class RunValidationsGetAllQueryDto extends PagedQueryDto {
  @EnumQueryProperty(RunValidationStatus, {
    description: 'Only validations with this status'
  })
  readonly status?: RunValidationStatus;

  @IntQueryProperty({ description: 'Only validations of runs by this user' })
  readonly userID?: number;

  @IntQueryProperty({ description: 'Only validations of runs on this map' })
  readonly mapID?: number;
}

export class RunValidationJobDto implements RunValidationJob {
  @IdProperty({ bigint: true })
  readonly id: number;

  @ApiProperty({ type: String, description: 'SHA1 of the validation file' })
  @IsHash('sha1')
  readonly fileHash: string;

  @ApiProperty({ type: String })
  @IsString()
  readonly mapName: string;

  @ApiProperty({ type: String, description: 'SHA1 of the BSP' })
  @IsHash('sha1')
  readonly bspHash: string;

  @ApiProperty({ type: String })
  @IsUrl({ require_tld: false })
  readonly bspDownloadURL: string;

  @ApiProperty({ type: String, description: 'SHA1 of zones' })
  @IsHash('sha1')
  readonly zoneHash: string;

  @ApiProperty({
    type: String,
    description: 'The zone file, byte for byte as zoneHash was taken of it'
  })
  @IsString()
  readonly zones: string;

  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType)
  readonly trackType: TrackType;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  readonly trackNum: number;

  @EnumProperty(Style)
  readonly style: Style;

  @ApiProperty({ type: Number })
  @IsNumber()
  readonly time: number;

  @ApiProperty({ type: Number, description: 'Ticks in the validation file' })
  @IsInt()
  readonly tickCount: number;

  @ApiProperty({ type: String })
  @IsString()
  readonly gameVersion: string;

  @ApiProperty({ type: String })
  @IsString()
  readonly buildID: string;

  @ApiProperty({ type: Number })
  @IsInt()
  readonly platform: number;

  @ApiProperty({
    type: Number,
    description:
      'Times the validation was handed to a worker, this one included'
  })
  @IsInt()
  readonly attempts: number;
}

export class ClaimRunValidationJobDto implements ClaimRunValidationJob {
  @ApiProperty({
    type: String,
    description: 'Name the worker goes by, the same in all its requests'
  })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  readonly worker: string;

  @ApiProperty({
    type: Number,
    description: 'Platform of the game builds the worker holds'
  })
  @IsInt()
  @Min(1)
  readonly platform: number;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description:
      'Commits of the game builds the worker holds. Runs of any build are handed out when left out.'
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  readonly builds?: string[];
}

export class RunValidationVerdictDto implements RunValidationVerdict {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  readonly worker: string;

  @EnumProperty(RunValidatorVerdict)
  readonly verdict: RunValidatorVerdict;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(64)
  readonly code: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(1000)
  readonly reason: string;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  readonly ticksSimulated: number;

  @ApiProperty({ type: Number })
  @IsNumber()
  @Min(0)
  readonly playSeconds: number;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(64)
  readonly validatorBuild: string;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  readonly validatorPlatform: number;
}
