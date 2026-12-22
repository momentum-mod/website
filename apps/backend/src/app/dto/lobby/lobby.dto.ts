import {
  Gamemode,
  MapLobbyPlayerCount,
  MapLobbyPlayerCounts
} from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { EnumProperty, IdProperty, NestedProperty } from '../decorators';

/** Body of the `lobby.mapcounts` message. */
export class MapLobbyPlayerCountsQueryDto {
  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;
}

export class MapLobbyPlayerCountDto implements MapLobbyPlayerCount {
  @IdProperty()
  readonly mapID: number;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  readonly count: number;
}

/**
 * Response to `lobby.mapcounts`: the number of players in each map's lobbies.
 * Maps with nobody in them are omitted.
 */
export class MapLobbyPlayerCountsDto implements MapLobbyPlayerCounts {
  @EnumProperty(Gamemode)
  readonly gamemode: Gamemode;

  @NestedProperty(MapLobbyPlayerCountDto, { isArray: true, required: true })
  readonly counts: MapLobbyPlayerCountDto[];
}
