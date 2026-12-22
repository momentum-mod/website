import { Module } from '@nestjs/common';
import { PlayerStatusModule } from '../player-status/player-status.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { RunAnnouncementsService } from './run-announcements.service';

@Module({
  imports: [PlayerStatusModule, WebsocketsModule],
  providers: [RunAnnouncementsService],
  exports: [RunAnnouncementsService]
})
export class RunAnnouncementsModule {}
