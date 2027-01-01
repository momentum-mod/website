import {
  Gamemode,
  LeaderboardType,
  TrackType,
  UserCompletion
} from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { EnumProperty } from '../decorators';

export class UserCompletionDto implements UserCompletion {
  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType, {
    description: 'The type of track (main, stage or bonus)'
  })
  readonly trackType: TrackType;

  @EnumProperty(LeaderboardType, { description: 'Either ranked or unranked' })
  readonly type: LeaderboardType;

  @ApiProperty({
    type: Number,
    description: 'The tier of the tracks, null for stages',
    nullable: true
  })
  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  readonly tier: number | null;

  @ApiProperty({
    type: Number,
    description: 'Number of these tracks the user has completed'
  })
  @IsInt()
  readonly completed: number;

  @ApiProperty({ type: Number, description: 'Number of these tracks' })
  @IsInt()
  readonly total: number;
}
