import {
  Gamemode,
  TrackType,
  UserMapPlayStats,
  UserTrackStats
} from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsInt, IsOptional } from 'class-validator';
import {
  EnumProperty,
  IdProperty,
  NestedProperty,
  SafeBigIntToNumber
} from '../decorators';

export class UserTrackStatsDto implements UserTrackStats {
  @IdProperty()
  readonly userID: number;

  @IdProperty()
  readonly mapID: number;

  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType)
  readonly trackType: TrackType;

  @ApiProperty()
  @IsInt()
  readonly trackNum: number;

  @ApiProperty({ description: 'Runs at least 3 seconds long' })
  @IsInt()
  readonly attempts: number;

  @ApiProperty({ description: 'Milliseconds of run time', type: Number })
  @IsInt()
  @SafeBigIntToNumber()
  readonly timePlayed: number;

  @ApiProperty()
  @IsInt()
  readonly completions: number;

  @ApiProperty({ type: String, nullable: true })
  @IsDateString()
  @IsOptional()
  readonly firstCompletionDate: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null when the first completion predates stat tracking'
  })
  @IsInt()
  @IsOptional()
  readonly firstCompletionAttempts: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Milliseconds of run time the first completion took'
  })
  @IsInt()
  @IsOptional()
  readonly firstCompletionTimePlayed: number | null;

  @ApiProperty({ type: String })
  @IsDateString()
  readonly lastPlayed: string;
}

export class UserMapPlayStatsDto implements UserMapPlayStats {
  @ApiProperty({ description: 'Milliseconds of run time', type: Number })
  @IsInt()
  @SafeBigIntToNumber()
  readonly timePlayed: number;

  @ApiProperty({ type: String, nullable: true })
  @IsDateString()
  @IsOptional()
  readonly firstPlayed: string | null;

  @NestedProperty(UserTrackStatsDto, { isArray: true, required: true })
  readonly tracks: UserTrackStatsDto[];
}
