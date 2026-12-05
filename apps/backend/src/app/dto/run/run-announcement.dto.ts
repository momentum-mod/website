import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString
} from 'class-validator';
import {
  Gamemode,
  RunAnnouncement,
  RunAnnouncementReason,
  Style,
  TrackType
} from '@momentum/constants';
import { EnumProperty, IdProperty } from '../decorators';
import { IsSteamCommunityID } from '../../validators';

/**
 * Body of the `run.announce` message, pushed to players who should hear about
 * another player's run.
 */
export class RunAnnouncementDto implements RunAnnouncement {
  @ApiProperty({
    type: Number,
    description: `Bit flags of why the player is being told (${RunAnnouncementReason.MAP} map, ${RunAnnouncementReason.LOBBY} lobby, ${RunAnnouncementReason.SPECTATING} spectating)`
  })
  @IsInt()
  readonly reasons: number;

  @IdProperty({ description: 'ID of the player who did the run' })
  readonly userID: number;

  @ApiProperty({ type: String })
  @IsSteamCommunityID()
  readonly steamID: string;

  @ApiProperty({ type: String })
  @IsString()
  readonly alias: string;

  @IdProperty()
  readonly mapID: number;

  @ApiProperty({ type: String })
  @IsString()
  readonly mapName: string;

  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @EnumProperty(TrackType)
  readonly trackType: TrackType;

  @ApiProperty({ type: Number })
  @IsInt()
  readonly trackNum: number;

  @EnumProperty(Style)
  readonly style: Style;

  @ApiProperty({ type: Number })
  @IsNumber()
  readonly time: number;

  @ApiProperty({ type: Boolean })
  @IsBoolean()
  readonly isWR: boolean;

  @ApiProperty({ type: Boolean })
  @IsBoolean()
  readonly isPB: boolean;

  @ApiProperty({ type: Number, required: false, description: 'Only for PBs' })
  @IsOptional()
  @IsInt()
  readonly rank?: number;

  @ApiProperty({ type: Number })
  @IsInt()
  readonly totalRuns: number;

  @ApiProperty({
    type: Number,
    required: false,
    description:
      "The previous WR's time for a WR, otherwise the player's previous PB's, if any"
  })
  @IsOptional()
  @IsNumber()
  readonly previousTime?: number;
}
