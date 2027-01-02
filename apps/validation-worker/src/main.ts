import * as dotenv from 'dotenv';
import { hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { RunValidatorVerdict } from '@momentum/constants';
import { Backend } from './backend';
import { Validator, Verdict } from './validator';

// As MomValidation::Platform in the game
const PLATFORMS: Partial<Record<NodeJS.Platform, number>> = {
  win32: 1,
  linux: 2
};

const DEFAULT_EXECUTABLES: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'bin/win64/momentum.exe',
  linux: 'bin/linux64/momentum'
};

function env(name: string, fallback?: string): string {
  const value = process.env[name] || fallback;
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Takes run validations from the backend one at a time, has the game's
 * validator play each, and gives the backend its verdict.
 *
 * With --once it quits when no validation is waiting, instead of asking again.
 */
async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '.env') });
  dotenv.config();

  const platform = PLATFORMS[process.platform];
  if (!platform) throw new Error(`No validator runs on ${process.platform}`);

  const once = process.argv.includes('--once');
  const worker = env('VALIDATOR_NAME', hostname());
  const builds = env('VALIDATOR_BUILDS', '').split(',').filter(Boolean);
  const pollSeconds = Number(env('VALIDATOR_POLL_SECONDS', '10'));

  const backend = new Backend(
    env('BACKEND_URL').replace(/\/$/, ''),
    env('RUN_VALIDATION_WORKER_KEY')
  );
  const validator = new Validator({
    gameDir: env('VALIDATOR_GAME_DIR'),
    executable: env(
      'VALIDATOR_EXECUTABLE',
      DEFAULT_EXECUTABLES[process.platform]
    ),
    mod: env('VALIDATOR_MOD', 'momentum'),
    anyBuild: env('VALIDATOR_ANY_BUILD', '0') === '1',
    mapsDir: process.env['VALIDATOR_MAPS_DIR'] || undefined
  });

  for (;;) {
    const job = await backend.claimJob({
      worker,
      platform,
      builds: builds.length > 0 ? builds : undefined
    });

    if (!job) {
      if (once) return;
      await sleep(pollSeconds * 1000);
      continue;
    }

    let verdict: Verdict;
    try {
      const file = await backend.getJobFile(job.id, worker);
      verdict = await validator.validate(job, file);
    } catch (error) {
      // Nothing here says anything about the run, so the backend is told of
      // an error and hands the validation out again
      verdict = {
        verdict: RunValidatorVerdict.ERROR,
        code: 'worker_error',
        reason: String(error?.message ?? error).slice(0, 1000),
        ticksSimulated: 0,
        playSeconds: 0,
        validatorBuild: '',
        validatorPlatform: 0
      };
    }

    await backend.submitVerdict(job.id, { worker, ...verdict });
    console.log(
      `${job.id} ${job.mapName}: ${verdict.verdict} (${verdict.code}) ` +
        `${verdict.ticksSimulated}/${job.tickCount} ticks in ${verdict.playSeconds} s`
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
