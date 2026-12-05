import { Module } from '@nestjs/common';
import { LobbyModule } from '../lobby/lobby.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { RunAnnouncementsService } from './run-announcements.service';

@Module({
  imports: [LobbyModule, WebsocketsModule],
  providers: [RunAnnouncementsService],
  exports: [RunAnnouncementsService]
})
export class RunAnnouncementsModule {}
