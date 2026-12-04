import { Gamemode, TrackStats, TrackType } from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional } from 'class-validator';
import { EnumProperty } from '../decorators';

export class TrackStatsDto implements TrackStats {
  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType)
  readonly trackType: TrackType;

  @ApiProperty()
  @IsInt()
  readonly trackNum: number;

  @ApiProperty({
    description:
      'Players who have played the track: made an attempt or completed it'
  })
  @IsInt()
  readonly players: number;

  @ApiProperty({ description: 'Players who have completed the track' })
  @IsInt()
  readonly uniqueCompletions: number;

  @ApiProperty()
  @IsInt()
  readonly completions: number;

  @ApiProperty({ description: 'Total milliseconds of run time' })
  @IsInt()
  readonly timePlayed: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Fraction (0-1) of players who have completed the track (uniqueCompletions / players)'
  })
  @IsNumber()
  @IsOptional()
  readonly completionRate: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Average attempts it took players to complete the track for the first time'
  })
  @IsNumber()
  @IsOptional()
  readonly avgFirstCompletionAttempts: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Average milliseconds of run time it took players to complete the track for the first time'
  })
  @IsNumber()
  @IsOptional()
  readonly avgFirstCompletionTime: number | null;
}
