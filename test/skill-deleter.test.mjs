import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { SkillDeleteError, trashSkill } from '../src/skill-deleter.mjs';

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'skill-deleter-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('envía a trash únicamente la carpeta exacta de la skill', async (context) => {
  const root = await fixture(context);
  const skillDirectory = join(root, 'skills', 'example');
  const skillPath = join(skillDirectory, 'SKILL.md');
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(skillPath, '# Skill\n');

  let trashedTarget;
  const result = await trashSkill(
    { path: skillPath, deletePath: skillDirectory, relativePath: 'skills/example/SKILL.md' },
    async (target) => { trashedTarget = target; },
  );

  assert.equal(trashedTarget, skillDirectory);
  assert.deepEqual(result, { trashed: true });
});

test('elimina el enlace registrado sin apuntar al repositorio enlazado', async (context) => {
  const root = await fixture(context);
  const registry = join(root, 'registry');
  const source = join(root, 'source-skill');
  const registeredLink = join(registry, 'linked-skill');
  await mkdir(registry, { recursive: true });
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), '# Linked\n');
  await symlink(source, registeredLink);

  let trashedTarget;
  await trashSkill(
    { path: join(source, 'SKILL.md'), deletePath: registeredLink, relativePath: '~/.codex/skills/linked-skill/SKILL.md' },
    async (target) => { trashedTarget = target; },
  );

  assert.equal(trashedTarget, registeredLink);
});

test('protege las skills de sistema', async (context) => {
  const root = await fixture(context);
  const skillDirectory = join(root, '.system', 'protected');
  const skillPath = join(skillDirectory, 'SKILL.md');
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(skillPath, '# Protected\n');

  await assert.rejects(
    () => trashSkill({ path: skillPath, deletePath: skillDirectory, relativePath: '~/.codex/skills/.system/protected/SKILL.md' }),
    (error) => error instanceof SkillDeleteError && error.statusCode === 403,
  );
});
