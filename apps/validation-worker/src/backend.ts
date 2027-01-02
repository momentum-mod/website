import {
  ClaimRunValidationJob,
  RunValidationJob,
  RunValidationVerdict
} from '@momentum/constants';

const WORKER_KEY_HEADER = 'x-validation-worker-key';

/** The backend's API for validation workers. */
export class Backend {
  constructor(
    private readonly url: string,
    private readonly workerKey: string
  ) {}

  /** The oldest validation that is waiting, or nothing if there is none. */
  async claimJob(
    body: ClaimRunValidationJob
  ): Promise<RunValidationJob | undefined> {
    const res = await this.fetch('run-validation/jobs/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });

    return res.status === 204 ? undefined : res.json();
  }

  async getJobFile(id: number, worker: string): Promise<Buffer> {
    const res = await this.fetch(
      `run-validation/jobs/${id}/file?worker=${encodeURIComponent(worker)}`
    );

    return Buffer.from(await res.arrayBuffer());
  }

  async submitVerdict(id: number, body: RunValidationVerdict): Promise<void> {
    await this.fetch(`run-validation/jobs/${id}/verdict`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  private async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.url}/v1/${path}`, {
      ...init,
      headers: { ...init.headers, [WORKER_KEY_HEADER]: this.workerKey }
    });

    if (!res.ok)
      throw new Error(
        `${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`
      );

    return res;
  }
}
