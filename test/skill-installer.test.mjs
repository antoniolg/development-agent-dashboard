import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  SkillInstallError,
  installSkillFromGitHub,
  resolveInstallDestinations,
  validateGitHubSkillUrl,
} from '../src/skill-installer.mjs';

test('acepta solo URLs HTTPS que apuntan a una carpeta de GitHub', () => {
  assert.deepEqual(
    validateGitHubSkillUrl('https://github.com/openai/skills/tree/main/skills/.curated/example'),
    { name: 'example', url: 'https://github.com/openai/skills/tree/main/skills/.curated/example' },
  );
  for (const url of [
    'http://github.com/openai/skills/tree/main/skills/example',
    'https://example.com/openai/skills/tree/main/skills/example',
    'https://github.com/openai/skills',
    'https://github.com/openai/skills/tree/main/example?download=1',
  ]) {
    assert.throws(() => validateGitHubSkillUrl(url), SkillInstallError);
  }
});

test('resuelve global y agentes exclusivamente dentro de sus ámbitos', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-installer-destination-'));
  const home = join(root, 'home');
  const contextPath = join(root, 'team');
  await mkdir(contextPath, { recursive: true });
  const inventory = { teams: [{ codexProjectId: 'team-id', available: true, contextPath }] };

  assert.deepEqual(await resolveInstallDestinations({ scope: 'global', inventory, home }), [
    await realpath(join(home, '.codex', 'skills')),
    await realpath(join(home, '.agents', 'skills')),
  ]);
  assert.deepEqual(
    await resolveInstallDestinations({ scope: 'team-id', inventory, home }),
    [await realpath(join(contextPath, '.agents', 'skills'))],
  );
  await assert.rejects(() => resolveInstallDestinations({ scope: 'unknown', inventory, home }), /destination agent is unavailable/);
});

test('invoca el helper sin shell con URL y destino validados', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-installer-runner-'));
  const installerScript = join(root, 'installer.py');
  const contextPath = join(root, 'team');
  await mkdir(contextPath, { recursive: true });
  await writeFile(installerScript, '# fixture');
  let invocation;

  const result = await installSkillFromGitHub({
    url: 'https://github.com/acme/skills/tree/main/example',
    scope: 'team-id',
    inventory: { teams: [{ codexProjectId: 'team-id', available: true, contextPath }] },
    installerScript,
    runner: async (options) => {
      invocation = options;
      return { stdout: 'Installed example' };
    },
  });

  assert.equal(invocation.scriptPath, installerScript);
  assert.equal(invocation.url, 'https://github.com/acme/skills/tree/main/example');
  assert.equal(invocation.destination, await realpath(join(contextPath, '.agents', 'skills')));
  assert.deepEqual(result, {
    installed: true,
    name: 'example',
    scope: 'team-id',
    destinations: 1,
    message: 'Installed example',
  });
});

test('deduplica registros globales que apuntan al mismo directorio real', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-installer-global-links-'));
  const home = join(root, 'home');
  const shared = join(root, 'shared-skills');
  await mkdir(join(home, '.codex'), { recursive: true });
  await mkdir(join(home, '.agents'), { recursive: true });
  await mkdir(shared);
  const { symlink } = await import('node:fs/promises');
  await symlink(shared, join(home, '.codex', 'skills'));
  await symlink(shared, join(home, '.agents', 'skills'));

  assert.deepEqual(await resolveInstallDestinations({ scope: 'global', inventory: { teams: [] }, home }), [await realpath(shared)]);
});

test('instala global en ambos registros cuando son directorios distintos', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-installer-global-distinct-'));
  const home = join(root, 'home');
  const installerScript = join(root, 'installer.py');
  await writeFile(installerScript, '# fixture');
  const destinations = [];

  const result = await installSkillFromGitHub({
    url: 'https://github.com/acme/skills/tree/main/example',
    scope: 'global',
    inventory: { teams: [] },
    home,
    installerScript,
    runner: async ({ destination }) => {
      destinations.push(destination);
      return { stdout: `Installed in ${destination}` };
    },
  });

  assert.deepEqual(destinations, [
    await realpath(join(home, '.codex', 'skills')),
    await realpath(join(home, '.agents', 'skills')),
  ]);
  assert.equal(result.destinations, 2);
});

test('rechaza nombres ya registrados aunque estén en otra convención', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-installer-existing-'));
  const installerScript = join(root, 'installer.py');
  await writeFile(installerScript, '# fixture');

  await assert.rejects(() => installSkillFromGitHub({
    url: 'https://github.com/openai/skills/tree/main/skills/.system/skill-installer',
    scope: 'global',
    inventory: { globalSkills: [{ name: 'skill-installer', deletePath: join(root, '.system', 'skill-installer') }], teams: [] },
    home: join(root, 'home'),
    installerScript,
    runner: async () => { throw new Error('no debe ejecutarse'); },
  }), (error) => error instanceof SkillInstallError && error.statusCode === 409);
});
