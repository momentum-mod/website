import { Injectable, Logger } from '@nestjs/common';
import { RunAnnouncementDto, WsResponseDto } from '../../dto';
import { PlayerStatusService } from '../player-status/player-status.service';
import { WebsocketService } from '../websockets/websocket.service';
import {
  AnnouncedRun,
  buildRunAnnouncements,
  isMainWR,
  StyleResult
} from './run-announcements.util';

/**
 * Tells other players about runs over the game WebSocket: main track WRs to
 * everyone on the map, notable runs to the runner's lobby, and every
 * completion to whoever is spectating the runner. Only players in the run's
 * gamemode hear about it, except in hosted lobbies.
 */
@Injectable()
export class RunAnnouncementsService {
  private readonly logger = new Logger(RunAnnouncementsService.name);

  constructor(
    private readonly playerStatus: PlayerStatusService,
    private readonly wsService: WebsocketService
  ) {}

  /**
   * Announce a submitted run. Never throws, as the run is already saved.
   */
  async announce(run: AnnouncedRun, results: StyleResult[]): Promise<void> {
    try {
      const runnerStatus = await this.playerStatus.getStatus(run.userID);
      const [mapPlayers, lobbyMembers] = await Promise.all([
        results.some((result) => isMainWR(run, result))
          ? this.playerStatus.getMapPlayers(run.gamemode, run.mapID)
          : [],
        runnerStatus?.lobbyID
          ? this.playerStatus.getLobbyMemberStatuses(runnerStatus.lobbyID)
          : []
      ]);

      const announcements = buildRunAnnouncements(
        run,
        results,
        mapPlayers,
        lobbyMembers.map(({ userID, status }) => ({
          userID,
          isMapLobby: status.isMapLobby,
          gamemode: status.gamemode,
          spectatingSteamID: status.spectatingSteamID
        }))
      );

      for (const { userIDs, announcement } of announcements) {
        this.wsService.broadcastToUsers(
          userIDs,
          new WsResponseDto(RunAnnouncementDto, 'run.announce', {
            ...announcement
          })
        );
      }
    } catch (error) {
      this.logger.error(
        `announce: failed (userID=${run.userID}, mapID=${run.mapID})`,
        error
      );
    }
  }
}
