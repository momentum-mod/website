import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString
} from 'class-validator';
import { CompletedRun, Style, XpGain } from '@momentum/constants';
import { EnumProperty, NestedProperty } from '../decorators';
import { LeaderboardRunDto } from './leaderboard-run.dto';

class CosXpGain {
  @ApiProperty({ type: Number, description: 'Integer amount of levels gained' })
  @IsInt()
  readonly gainLvl: number;

  @ApiProperty({
    type: Number,
    description: 'Cosmetic XP of player before the run'
  })
  @IsInt()
  readonly oldXP: number;

  @ApiProperty({
    type: Number,
    description: 'Cosmetic XP of player after the run'
  })
  @IsInt()
  readonly gainXP: number;
}

export class XpGainDto implements XpGain {
  // @ApiProperty({ type: Number, description: 'New ranked XP of player' })
  // @IsInt()
  // readonly rankXP: number;

  @NestedProperty(CosXpGain)
  readonly cosXP: CosXpGain;
}

export class CompletedRunDto implements CompletedRun {
  @ApiProperty({
    type: Number,
    description: 'The overall time of the run (ticks * tickRate)'
  })
  @IsNumber()
  readonly time: number;

  @EnumProperty(Style, { description: 'The style of the run' })
  readonly style: number;

  @ApiProperty({
    description: 'Whether the run is the new world record for this track',
    type: Boolean
  })
  @IsBoolean()
  readonly isNewWorldRecord: boolean;

  @ApiProperty({
    description:
      "Whether the run is the player's new personal best for this track",
    type: Boolean
  })
  @IsBoolean()
  readonly isNewPersonalBest: boolean;

  @NestedProperty(XpGainDto)
  readonly xp: XpGainDto;

  @ApiProperty({
    description: 'Total runs on the leaderboard, including the submitted run'
  })
  @IsInt()
  readonly totalRuns: number;

  @NestedProperty(LeaderboardRunDto, { required: false })
  readonly newPersonalBest?: LeaderboardRunDto;

  @NestedProperty(LeaderboardRunDto, {
    required: false,
    description: 'The last personal best run of the player, if any'
  })
  readonly lastPersonalBest?: LeaderboardRunDto;

  @NestedProperty(LeaderboardRunDto, {
    required: false,
    description: 'World record for the leaderboard before this run, if any'
  })
  readonly worldRecord?: LeaderboardRunDto;

  // Needed for run announcements, as the receiver may not know the map
  @ApiProperty({
    type: String,
    required: false,
    description: 'Name of the map'
  })
  @IsOptional()
  @IsString()
  readonly mapName?: string;
}
