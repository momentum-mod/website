import {
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  RawBodyRequest,
  Req,
  UseGuards
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiParam,
  ApiTags
} from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { GameAuthGuard } from '../auth/jwt/game.guard';
import { CompletedRunDto } from '../../dto';
import { LoggedInUser } from '../../decorators';
import { ParseIntSafePipe } from '../../pipes';
import { RunSessionService } from './run/run-session.service';
import { KillswitchGuard } from '../killswitch/killswitch.guard';
import { Killswitch } from '../killswitch/killswitch.decorator';
import { KillswitchType } from '@momentum/constants';

export const REPLAY_SIZE_HEADER = 'x-replay-size';

// Run sessions are created, updated and invalidated over the WebSocket game
// connection (see GameConnectionGateway). Only the run submission / replay
// upload remains here, since WebSockets aren't well suited to large binary
// uploads.
@Controller('session')
@UseGuards(GameAuthGuard)
@ApiTags('Session')
@ApiBearerAuth()
export class SessionController {
  constructor(private readonly runSessionService: RunSessionService) {}

  @Post('/run/:sessionID/end')
  @UseGuards(KillswitchGuard)
  @Killswitch(KillswitchType.RUN_SUBMISSION)
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'sessionID',
    type: Number,
    description: 'Target Session ID',
    required: true
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    type: 'application/octet-stream',
    description:
      'Octet-stream of a replay data, followed by the validation file of the run if the game made one',
    required: true
  })
  @ApiHeader({
    name: REPLAY_SIZE_HEADER,
    required: false,
    description:
      'Size of the replay in bytes, sent when a validation file follows it in the body'
  })
  completeRunSession(
    @LoggedInUser('id') userID: number,
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Param('sessionID', ParseIntSafePipe) sessionID: number
  ): Promise<CompletedRunDto[]> {
    const body = req.rawBody;
    if (!body || !Buffer.isBuffer(body))
      throw new BadRequestException('File is not a valid replay');

    const [replayBuffer, validationBuffer] = splitRunUpload(
      body,
      req.headers[REPLAY_SIZE_HEADER]
    );

    return this.runSessionService.completeSession(
      userID,
      sessionID,
      replayBuffer,
      validationBuffer
    );
  }
}

/**
 * The game can't send multipart bodies, so the validation file of a run comes
 * in the same body as the replay, after it. The game then sends the size of the
 * replay in a header. Without the header, the whole body is the replay.
 */
export function splitRunUpload(
  body: Buffer,
  replaySize: string | string[] | undefined
): [replay: Buffer, validationFile: Buffer | undefined] {
  if (replaySize === undefined) return [body, undefined];

  const size = Number(replaySize);
  if (
    typeof replaySize !== 'string' ||
    !/^\d+$/.test(replaySize) ||
    size === 0 ||
    size > body.length
  )
    throw new BadRequestException('Invalid replay size');

  return [
    body.subarray(0, size),
    size < body.length ? body.subarray(size) : undefined
  ];
}
