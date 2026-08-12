import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { resolveManifestPath } from '../src/manifest-path.mjs';

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'agent-dashboard-manifest-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'), { recursive: true });
  return root;
}

test('uses the public template when no local manifest exists', async (context) => {
  const appRoot = await fixture(context);
  assert.equal(
    await resolveManifestPath({ appRoot }),
    join(appRoot, 'config', 'teams.json'),
  );
});

test('prefers an ignored local manifest', async (context) => {
  const appRoot = await fixture(context);
  const localManifestPath = join(appRoot, 'config', 'teams.local.json');
  await writeFile(localManifestPath, '{}');

  assert.equal(await resolveManifestPath({ appRoot }), localManifestPath);
});

test('an explicit override takes precedence', async (context) => {
  const appRoot = await fixture(context);
  const override = join(appRoot, 'custom.json');
  assert.equal(
    await resolveManifestPath({ appRoot, override }),
    resolve(override),
  );
});
