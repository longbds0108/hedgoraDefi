// The keeper image copies files one by one: every local module the entry points import must be in the COPY line,
// or the container crashes at start (ERR_MODULE_NOT_FOUND, seen on Railway on 2026-12-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localImports = (file, seen = new Set()) => {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(join(root, file), 'utf8');
  for (const [, dep] of src.matchAll(/(?:from |import\()'\.\/([\w.-]+\.mjs)'/g)) localImports(dep, seen);
  return seen;
};

test('the Dockerfile copies every local module of start.mjs (keeper and feed refresher) and starts start.mjs', () => {
  const docker = readFileSync(join(root, 'Dockerfile'), 'utf8');
  const copied = new Set(docker.split('\n').filter((l) => l.startsWith('COPY ') && l.includes('.mjs')).flatMap((l) => l.split(/\s+/).slice(1, -1)));
  const needed = localImports('start.mjs');
  for (const f of ['keeper.mjs', 'feed-refresher.mjs']) assert.ok(needed.has(f), `start.mjs does not load ${f}`);
  for (const f of needed) assert.ok(copied.has(f), `Dockerfile does not copy ${f}`);
  assert.match(docker, /^FROM node:24/m, 'Node 24, as package.json engines');
  assert.match(docker, /^CMD \["node", "start\.mjs"\]$/m, 'the image starts start.mjs, which runs the keeper by default');
});
