import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { FastifyReply } from 'fastify';
import { BypassJwtAuth } from '../../decorators';
import {
  ClaimRunValidationJobDto,
  RunValidationJobDto,
  RunValidationVerdictDto
} from '../../dto';
import { ParseIntSafePipe } from '../../pipes';
import { RunValidationService } from './run-validation.service';
import {
  RUN_VALIDATION_WORKER_KEY_HEADER,
  RunValidationWorkerGuard
} from './run-validation-worker.guard';

/** The API of the workers that validate runs. */
@Controller('run-validation')
@BypassJwtAuth()
@UseGuards(RunValidationWorkerGuard)
@SkipThrottle()
@ApiTags('Run Validation')
@ApiHeader({ name: RUN_VALIDATION_WORKER_KEY_HEADER, required: true })
export class RunValidationController {
  constructor(private readonly runValidationService: RunValidationService) {}

  @Post('/jobs/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Take the oldest validation that is waiting for a worker'
  })
  @ApiBody({ type: ClaimRunValidationJobDto, required: true })
  @ApiOkResponse({ type: RunValidationJobDto })
  @ApiNoContentResponse({ description: 'No validation is waiting' })
  async claimJob(
    @Body() body: ClaimRunValidationJobDto,
    @Res({ passthrough: true }) res: FastifyReply
  ): Promise<RunValidationJobDto | undefined> {
    const job = await this.runValidationService.claimJob(body);
    if (!job) res.status(HttpStatus.NO_CONTENT);
    return job ?? undefined;
  }

  @Get('/jobs/:validationID/file')
  @Header('Content-Type', 'application/octet-stream')
  @ApiOperation({
    summary: 'Download the validation file of a validation the worker holds'
  })
  @ApiParam({ name: 'validationID', type: Number, required: true })
  @ApiOkResponse({ description: 'The validation file' })
  @ApiNotFoundResponse({ description: 'No such validation' })
  @ApiConflictResponse({ description: 'The worker does not hold it' })
  async getJobFile(
    @Param('validationID', ParseIntSafePipe) validationID: number,
    @Query('worker') worker: string
  ): Promise<StreamableFile> {
    return new StreamableFile(
      await this.runValidationService.getJobFile(validationID, worker)
    );
  }

  @Post('/jobs/:validationID/verdict')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Give the verdict on a validation the worker holds'
  })
  @ApiParam({ name: 'validationID', type: Number, required: true })
  @ApiBody({ type: RunValidationVerdictDto, required: true })
  @ApiNoContentResponse({ description: 'The verdict was recorded' })
  @ApiNotFoundResponse({ description: 'No such validation' })
  @ApiConflictResponse({ description: 'The worker does not hold it' })
  submitVerdict(
    @Param('validationID', ParseIntSafePipe) validationID: number,
    @Body() body: RunValidationVerdictDto
  ): Promise<void> {
    return this.runValidationService.submitVerdict(validationID, body);
  }
}
