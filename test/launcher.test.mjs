import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..');
const installer = join(repoRoot, 'scripts', 'install-launcher.sh');

test('usa herramientas presentes en la instalación base de macOS', async () => {
  for (const command of ['/usr/bin/curl', '/bin/kill', '/bin/ps', '/bin/unlink', '/usr/bin/open']) {
    await access(command, constants.X_OK);
  }
});

test('instala un bundle reproducible que apunta al repositorio', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'agent-dashboard-launcher-'));
  const appPath = join(fixture, 'Agent Dashboard.app');
  const result = spawnSync('/bin/sh', [installer], {
    cwd: repoRoot,
    env: { ...process.env, AGENT_DASHBOARD_APP_PATH: appPath },
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    (await readFile(join(appPath, 'Contents', 'Resources', 'dashboard-root'), 'utf8')).trim(),
    repoRoot,
  );
  assert.equal(
    (await readFile(join(appPath, 'Contents', 'Resources', 'launcher-id'), 'utf8')).trim(),
    'io.devexpert.agent-dashboard',
  );
  await access(join(appPath, 'Contents', 'MacOS', 'agent-dashboard'), constants.X_OK);
  await access(join(appPath, 'Contents', 'Resources', 'AppIcon.icns'), constants.R_OK);
  assert.match(await readFile(join(appPath, 'Contents', 'Info.plist'), 'utf8'), /io\.devexpert\.agent-dashboard/);
  assert.match(await readFile(join(appPath, 'Contents', 'Info.plist'), 'utf8'), /<string>AppIcon<\/string>/);
});

test('no sobrescribe una aplicación ajena', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'agent-dashboard-unrelated-'));
  const appPath = join(fixture, 'Agent Dashboard.app');
  await mkdir(appPath);
  await writeFile(join(appPath, 'unrelated.txt'), 'keep');

  const result = spawnSync('/bin/sh', [installer], {
    cwd: repoRoot,
    env: { ...process.env, AGENT_DASHBOARD_APP_PATH: appPath },
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to overwrite/);
  assert.equal((await stat(join(appPath, 'unrelated.txt'))).isFile(), true);
});
