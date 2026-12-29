import { Module } from '@nestjs/common';
import { DbModule } from '../database/db.module';
import { FileStoreModule } from '../filestore/file-store.module';
import { RunValidationService } from './run-validation.service';

@Module({
  imports: [DbModule, FileStoreModule],
  providers: [RunValidationService],
  exports: [RunValidationService]
})
export class RunValidationModule {}
