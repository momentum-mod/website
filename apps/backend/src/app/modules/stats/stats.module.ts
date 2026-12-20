import { Module } from '@nestjs/common';
import { DbModule } from '../database/db.module';
import { ValkeyModule } from '../valkey/valkey.module';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';
import { TrackStatsService } from './track-stats.service';

@Module({
  imports: [DbModule, ValkeyModule],
  controllers: [StatsController],
  providers: [StatsService, TrackStatsService],
  exports: [TrackStatsService]
})
export class StatsModule {}
