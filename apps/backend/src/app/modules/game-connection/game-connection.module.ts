import { Module } from '@nestjs/common';
import { GameConnectionGateway } from './game-connection.gateway';
import { SessionModule } from '../session/session.module';
import { PlayerStatusModule } from '../player-status/player-status.module';
import { ReportsModule } from '../reports/reports.module';

@Module({
  imports: [SessionModule, PlayerStatusModule, ReportsModule],
  providers: [GameConnectionGateway]
})
export class GameConnectionModule {}
