import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  RunValidationJob,
  RunValidationVerdict,
  RunValidatorVerdict
} from '@momentum/constants';

export interface ValidatorOptions {
  gameDir: string;
  executable: string;
  mod: string;
  anyBuild: boolean;
  mapsDir?: string;
}

export type Verdict = Omit<RunValidationVerdict, 'worker'>;

// Launching the game and loading the map, before any tick is played
const LOAD_TIMEOUT_SECONDS = 180;
// Far below what a validator plays, so that only one that hangs runs out
const MIN_TICKS_PER_SECOND = 200;

const sha1 = (data: Buffer) =>
  createHash('sha1').update(data).digest('hex').toUpperCase();

/**
 * Runs the game as a validator on the validation file of a job.
 *
 * The game looks for the map and its zones in its own folders, so both are
 * put there first, as the versions that the run was made on.
 */
export class Validator {
  constructor(private readonly options: ValidatorOptions) {}

  async validate(job: RunValidationJob, file: Buffer): Promise<Verdict> {
    const modDir = path.join(this.options.gameDir, this.options.mod);

    const zones = Buffer.from(job.zones, 'utf8');
    if (sha1(zones) !== job.zoneHash.toUpperCase())
      return failure(
        RunValidatorVerdict.UNSUPPORTED,
        'zone_version',
        "the zones don't have the hash they came with"
      );

    const mapProblem = await this.placeMap(job, modDir);
    if (mapProblem) return mapProblem;

    // Which of the two the game reads depends on whether its map list has
    // the map, and both are this worker's own
    for (const source of ['local', 'online']) {
      const zonesDir = path.join(modDir, 'maps', 'zones', source);
      await mkdir(zonesDir, { recursive: true });
      await writeFile(path.join(zonesDir, `${job.mapName}.json`), zones);
    }

    // Both paths are relative to the mod folder. The game writes no verdict
    // to a path outside it.
    const filePath = `validation/${job.id}.mvr`;
    const verdictPath = `validation/${job.id}.json`;
    await mkdir(path.join(modDir, 'validation'), { recursive: true });
    await writeFile(path.join(modDir, filePath), file);
    await rm(path.join(modDir, verdictPath), { force: true });

    try {
      const timedOut = await this.runGame(
        filePath,
        verdictPath,
        LOAD_TIMEOUT_SECONDS + job.tickCount / MIN_TICKS_PER_SECOND
      );

      if (timedOut)
        return failure(
          RunValidatorVerdict.ERROR,
          'validator_timeout',
          'the validator did not finish in time'
        );

      return await readVerdict(path.join(modDir, verdictPath));
    } finally {
      await rm(path.join(modDir, filePath), { force: true });
      await rm(path.join(modDir, verdictPath), { force: true });
    }
  }

  /** Puts the BSP of the job where the game loads maps from. */
  private async placeMap(
    job: RunValidationJob,
    modDir: string
  ): Promise<Verdict | undefined> {
    const hash = job.bspHash.toUpperCase();
    const target = path.join(modDir, 'maps', `${job.mapName}.bsp`);
    const hasHash = async (file: string) =>
      sha1(await readFile(file).catch(() => Buffer.alloc(0))) === hash;

    if (await hasHash(target)) return;

    await mkdir(path.dirname(target), { recursive: true });

    if (this.options.mapsDir) {
      const stored = path.join(this.options.mapsDir, `${job.mapName}.bsp`);
      if (await hasHash(stored)) {
        await copyFile(stored, target);
        return;
      }
    }

    const res = await fetch(job.bspDownloadURL);
    if (!res.ok)
      return failure(
        RunValidatorVerdict.ERROR,
        'map_download',
        `downloading the map gave ${res.status}`
      );

    const bsp = Buffer.from(await res.arrayBuffer());
    if (sha1(bsp) !== hash)
      return failure(
        RunValidatorVerdict.ERROR,
        'map_download',
        "the downloaded map doesn't have the hash of the run's map"
      );

    await writeFile(target, bsp);
  }

  /** @returns Whether the game had to be stopped for taking too long */
  private runGame(
    filePath: string,
    verdictPath: string,
    timeoutSeconds: number
  ): Promise<boolean> {
    const args = [
      '-game',
      this.options.mod,
      '-textmode',
      '-noshaderapi',
      '-nosound',
      '-nojserrors',
      '-multirun',
      '-validate',
      filePath,
      '-verdict',
      verdictPath
    ];
    if (this.options.anyBuild) args.push('-validateanybuild');

    const exe = path.join(this.options.gameDir, this.options.executable);
    // The Windows game quits at once when its output is redirected, so there
    // it's started with a console of its own
    const [command, commandArgs] =
      process.platform === 'win32'
        ? ['cmd.exe', ['/c', 'start', '""', '/wait', '/min', exe, ...args]]
        : [exe, args];

    return new Promise((resolve, reject) => {
      const game = spawn(command, commandArgs, {
        cwd: this.options.gameDir,
        stdio: 'ignore',
        windowsHide: true
      });

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (process.platform === 'win32')
          spawn('taskkill', ['/T', '/F', '/PID', String(game.pid)]);
        else game.kill('SIGKILL');
      }, timeoutSeconds * 1000);

      game.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      // The exit code says nothing: the game's is 1 after a verdict as well
      game.once('exit', () => {
        clearTimeout(timer);
        resolve(timedOut);
      });
    });
  }
}

async function readVerdict(file: string): Promise<Verdict> {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return failure(
      RunValidatorVerdict.ERROR,
      'no_verdict',
      'the validator quit without a verdict'
    );
  }

  const verdict = json['verdict'] as RunValidatorVerdict;
  if (!Object.values(RunValidatorVerdict).includes(verdict))
    return failure(
      RunValidatorVerdict.ERROR,
      'unknown_verdict',
      `the validator gave the verdict ${String(json['verdict'])}`
    );

  return {
    verdict,
    code: String(json['code'] ?? ''),
    reason: String(json['reason'] ?? ''),
    ticksSimulated: Number(json['ticksSimulated']) || 0,
    playSeconds: Number(json['playSeconds']) || 0,
    validatorBuild: String(json['validatorBuild'] ?? ''),
    validatorPlatform: Number(json['validatorPlatform']) || 0
  };
}

function failure(
  verdict: RunValidatorVerdict,
  code: string,
  reason: string
): Verdict {
  return {
    verdict,
    code,
    reason,
    ticksSimulated: 0,
    playSeconds: 0,
    validatorBuild: '',
    validatorPlatform: 0
  };
}
