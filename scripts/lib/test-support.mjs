// Shared helpers for the branch-support tests (no network, recorded fixtures only).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '__fixtures__');

/** Makes every real network access fail loudly. */
export function disableNetwork() {
  vi.stubGlobal('fetch', () => {
    throw new Error('rete disabilitata nei test');
  });
}

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const fixture = (name) => readJson(resolve(FIXTURES, name));
export const fixtureText = (name) => readFileSync(resolve(FIXTURES, name), 'utf8');
export const repoJson = (path) => readJson(resolve(REPO_ROOT, path));
