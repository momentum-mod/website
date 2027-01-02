import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { FastifyRequest } from 'fastify';

export const RUN_VALIDATION_WORKER_KEY_HEADER = 'x-validation-worker-key';

/**
 * Lets in validation workers, which are no users and have no JWT: they send
 * the secret in `runValidation.workerKey` instead.
 */
@Injectable()
export class RunValidationWorkerGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const key = this.config.getOrThrow('runValidation.workerKey');
    if (!key)
      throw new ServiceUnavailableException('Run validation is not set up');

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const sent = request.headers[RUN_VALIDATION_WORKER_KEY_HEADER];
    if (typeof sent !== 'string' || !sameKey(sent, key))
      throw new UnauthorizedException();

    return true;
  }
}

// timingSafeEqual needs buffers of one length
function sameKey(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}
