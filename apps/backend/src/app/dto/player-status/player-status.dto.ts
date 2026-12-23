import { Gamemode, PlayerStatus } from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, ValidateIf } from 'class-validator';
import { EnumProperty, IdProperty } from '../decorators';
import { IsSteamCommunityID } from '../../validators';

/**
 * Body of the `status.update` message: the Steam lobby the player is currently
 * in, if any, and the map they're on. Sent whenever any of it changes. A player
 * in neither sends `status.clear` instead.
 */
export class PlayerStatusDto implements PlayerStatus {
  // Required in a map lobby, and off a map, since a status needs one or both
  @ValidateIf(
    (status: PlayerStatusDto) =>
      status.lobbyID != null || status.isMapLobby || status.mapID == null
  )
  @ApiProperty({
    type: String,
    required: false,
    description: 'Steam ID of the lobby, as a uint64 string, if in one'
  })
  @IsSteamCommunityID()
  readonly lobbyID?: string;

  @ApiProperty({
    type: Boolean,
    description: 'Whether this is an automatic per-map lobby'
  })
  @IsBoolean()
  readonly isMapLobby: boolean;

  // Optional via @ValidateIf rather than `required: false`, whose @IsOptional
  // would also let a map lobby omit it. Map lobbies only exist while on their
  // map, so always have one.
  @ValidateIf(
    (status: PlayerStatusDto) =>
      status.isMapLobby || status.mapID != null || status.lobbyID == null
  )
  @IdProperty({ description: 'ID of the map the player is on, if any' })
  readonly mapID?: number;

  @ValidateIf((status: PlayerStatusDto) => status.mapID != null)
  @EnumProperty(Gamemode, {
    description: 'Gamemode the player is playing the map in, if on one'
  })
  readonly gamemode?: Gamemode;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Steam ID of the lobby member the player is spectating, if any'
  })
  @IsOptional()
  @IsSteamCommunityID()
  readonly spectatingSteamID?: string;
}
