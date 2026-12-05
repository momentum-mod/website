import { Module } from '@nestjs/common';
import { ValkeyModule } from '../valkey/valkey.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { PlayerStatusService } from './player-status.service';

@Module({
  imports: [ValkeyModule, WebsocketsModule],
  providers: [PlayerStatusService],
  exports: [PlayerStatusService]
})
export class PlayerStatusModule {}
