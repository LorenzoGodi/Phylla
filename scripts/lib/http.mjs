// HTTP plumbing for the branch-support pipeline: errors, retries, rate limiting, dev cache.
// This module and `opentree-client.mjs` are the only ones that perform I/O.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export class PipelineError extends Error {
  constructor(message, exitCode, options) {
    super(message, options);
    this.name = new.target.name;
    this.exitCode = exitCode;
  }
}
/** Release or taxonomy mismatch at start (exit 3). */
export class ReleaseMismatchError extends PipelineError {
  constructor(message) {
    super(message, 3);
  }
}
/** Release changed during the run, or a response carries another release (exit 4). */
export class PinMismatchError extends PipelineError {
  constructor(message) {
    super(message, 4);
  }
}
/** Network failure after retries (exit 5). */
export class NetworkError extends PipelineError {
  constructor(message, options) {
    super(message, 5, options);
  }
}
/** Request or byte budget exceeded (exit 6). */
export class BudgetError extends PipelineError {
  constructor(message) {
    super(message, 6);
  }
}
/** Replay asked for a request that the recording does not contain (exit 7). */
export class ReplayMissError extends PipelineError {
  constructor({ key, method, url, body }) {
    super(
      `Richiesta assente dalla registrazione: ${method} ${url}\nchiave ${key}\ncorpo ${JSON.stringify(body)?.slice(0, 2000)}`,
      7
    );
    this.key = key;
    this.url = url;
    this.body = body;
  }
}
/** Unexpected HTTP status or response shape (exit 1). */
export class HttpStatusError extends PipelineError {
  constructor(method, url, status, text) {
    super(`${method} ${url} ha risposto ${status}: ${String(text ?? '').slice(0, 300)}`, 1);
    this.status = status;
  }
}
/** `induced_subtree` rejected some ids (`400 {unknown: {id: reason}}`); exit 1 when it escapes the retries. */
export class UnknownIdsError extends PipelineError {
  constructor(unknown) {
    super(`Id sconosciuti all'albero sintetico: ${Object.keys(unknown).slice(0, 20).join(', ')}`, 1);
    this.unknown = unknown;
  }
}

const RETRYABLE_STATUS = (status) => status === 429 || status === 408 || status >= 500;
const isRetryableError = (error) =>
  error?.name === 'AbortError' || error?.name === 'TimeoutError' || error instanceof TypeError;

/**
 * One logical request with a per-attempt timeout and up to `maxRetries` retries (750 ms · 2^n backoff,
 * `Retry-After` honoured) on 429, 408, 5xx, timeouts and network errors. Other statuses are returned.
 */
export async function fetchWithRetry({
  fetchImpl,
  sleep,
  method,
  url,
  body,
  headers,
  timeoutMs,
  maxRetries = 5,
  onRetry
}) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let status;
    let text;
    let retryAfter;
    try {
      const response = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      status = response.status;
      retryAfter = response.headers?.get?.('retry-after') ?? null;
      text = await response.text();
    } catch (error) {
      clearTimeout(timer);
      if (isRetryableError(error) && attempt < maxRetries) {
        onRetry?.({ attempt, reason: error?.name ?? String(error) });
        await sleep(750 * 2 ** attempt);
        continue;
      }
      const cause = error?.cause ? ` (${error.cause.code ?? error.cause.message ?? error.cause})` : '';
      throw new NetworkError(`${method} ${url}: ${error?.message ?? error}${cause}`, { cause: error });
    }
    clearTimeout(timer);
    if (RETRYABLE_STATUS(status)) {
      if (attempt < maxRetries) {
        const seconds = Number(retryAfter);
        onRetry?.({ attempt, reason: `HTTP ${status}` });
        await sleep(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 750 * 2 ** attempt);
        continue;
      }
      throw new NetworkError(`${method} ${url}: HTTP ${status} dopo ${maxRetries + 1} tentativi`);
    }
    return { status, text };
  }
}

/** At most `concurrency` requests in flight, and at least `minIntervalMs` between request starts. */
export function createLimiter({ concurrency = 2, minIntervalMs = 100, sleep, now }) {
  let active = 0;
  const waiters = [];
  let gate = Promise.resolve();
  let lastStart = -Infinity;
  const acquire = () => {
    if (active < concurrency) {
      active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiters.push(resolve));
  };
  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else active--;
  };
  return async function run(task) {
    await acquire();
    try {
      const turn = gate.then(async () => {
        const wait = lastStart + minIntervalMs - now();
        if (wait > 0) await sleep(wait);
        lastStart = now();
      });
      gate = turn;
      await turn;
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * Dev cache: one raw response per request key, written atomically. The client stores only answers it has parsed and
 * accepted; a stored answer always replaces the previous one. With `read: false` (`--no-resume`) nothing is read.
 * `dir` is `.cache/opentree/<synth>+<ott>` (never under `node_modules`).
 */
export function createDevCache(dir, { read = true } = {}) {
  mkdirSync(dir, { recursive: true });
  const fileOf = (key) => join(dir, `${key}.json`);
  return {
    dir,
    get(key) {
      if (!read) return null;
      const file = fileOf(key);
      if (!existsSync(file)) return null;
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    put(key, raw) {
      const file = fileOf(key);
      const tmp = `${file}.tmp-${process.pid}`;
      writeFileSync(tmp, JSON.stringify(raw));
      renameSync(tmp, file);
    }
  };
}
