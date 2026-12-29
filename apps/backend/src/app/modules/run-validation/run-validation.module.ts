import { Module } from '@nestjs/common';
import { DbModule } from '../database/db.module';
import { FileStoreModule } from '../filestore/file-store.module';
import { RunValidationController } from './run-validation.controller';
import { RunValidationService } from './run-validation.service';
import { RunValidationWorkerGuard } from './run-validation-worker.guard';

@Module({
  imports: [DbModule, FileStoreModule],
  controllers: [RunValidationController],
  providers: [RunValidationService, RunValidationWorkerGuard],
  exports: [RunValidationService]
})
export class RunValidationModule {}
