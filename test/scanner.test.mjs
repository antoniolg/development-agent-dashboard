import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildInventory } from '../src/scanner.mjs';

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'agent-dashboard-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('solo carga equipos explícitos y configuración directa de cada ámbito', async (context) => {
  const root = await fixture(context);
  const home = join(root, 'home');
  const development = join(root, 'development');
  const content = join(root, 'content');
  const globalSkills = join(root, 'global-skills');
  const linkedGlobalSkill = join(root, 'linked-global-skill');
  const unrelated = join(development, 'unrelated-repository');
  const manifestPath = join(root, 'teams.json');

  await mkdir(join(home, '.codex'), { recursive: true });
  await mkdir(join(home, '.agents'), { recursive: true });
  await mkdir(join(globalSkills, 'global-skill'), { recursive: true });
  await mkdir(join(globalSkills, '.system', 'hidden-system-skill'), { recursive: true });
  await mkdir(linkedGlobalSkill, { recursive: true });
  await mkdir(join(development, '.agents', 'skills', 'dev-skill'), { recursive: true });
  await mkdir(join(content, 'skills', 'content-skill'), { recursive: true });
  await mkdir(join(unrelated, '.agents', 'skills', 'must-not-leak'), { recursive: true });
  await writeFile(join(home, '.codex', 'AGENTS.md'), '# Global\n');
  await writeFile(join(globalSkills, 'global-skill', 'SKILL.md'), '---\nname: global-skill\ndescription: Global.\n---\n');
  await writeFile(join(globalSkills, '.system', 'hidden-system-skill', 'SKILL.md'), '---\nname: hidden-system-skill\n---\n');
  await writeFile(join(linkedGlobalSkill, 'SKILL.md'), '---\nname: linked-global-skill\ndescription: Enlazada.\n---\n');
  await symlink(linkedGlobalSkill, join(globalSkills, 'linked-global-skill'));
  await symlink(globalSkills, join(home, '.codex', 'skills'));
  await symlink(globalSkills, join(home, '.agents', 'skills'));
  await writeFile(join(development, 'AGENTS.md'), '# Desarrollo\n');
  await writeFile(join(development, '.agents', 'skills', 'dev-skill', 'SKILL.md'), '---\nname: dev-skill\ndescription: Desarrollo.\n---\n');
  await writeFile(join(content, 'skills', 'content-skill', 'SKILL.md'), '---\nname: content-skill\ndescription: Contenido.\n---\n');
  await writeFile(join(unrelated, 'AGENTS.md'), '# No debe aparecer\n');
  await writeFile(join(unrelated, '.agents', 'skills', 'must-not-leak', 'SKILL.md'), '---\nname: must-not-leak\n---\n');
  await writeFile(manifestPath, JSON.stringify({
    schemaVersion: 1,
    teams: [
      { codexProjectId: 'project-development', name: 'Development', contextPath: development, color: '#4F8CFF', icon: 'square-terminal' },
      { codexProjectId: 'project-content', name: 'Content', contextPath: content, color: '#A879FF', icon: 'palette' },
    ],
  }));

  const inventory = await buildInventory({ manifestPath, home });
  assert.deepEqual(inventory.teams.map((team) => team.name), ['Development', 'Content']);
  assert.equal(inventory.summary.teams, 2);
  assert.equal(inventory.summary.localAgents, 1);
  assert.equal(inventory.summary.localSkills, 2);
  assert.equal(inventory.summary.globalSkills, 2);
  assert.deepEqual(inventory.globalSkills.map((skill) => skill.name), ['global-skill', 'linked-global-skill']);
  assert.equal(inventory.globalSkills.every((skill) => skill.deletable), true);
  assert.equal(JSON.stringify(inventory.globalSkills).includes('hidden-system-skill'), false);
  assert.equal(inventory.globalSkills[0].relativePath, '~/.codex/skills/global-skill/SKILL.md');
  assert.equal(inventory.globalSkills[1].relativePath, '~/.codex/skills/linked-global-skill/SKILL.md');
  assert.deepEqual(inventory.teams[0].skills.map((skill) => skill.name), ['dev-skill']);
  assert.equal(JSON.stringify(inventory).includes('must-not-leak'), false);
});

test('rechaza IDs de proyecto Codex duplicados', async (context) => {
  const root = await fixture(context);
  const manifestPath = join(root, 'teams.json');
  await writeFile(manifestPath, JSON.stringify({
    schemaVersion: 1,
    teams: [
      { codexProjectId: 'same-id', name: 'Uno', contextPath: root, color: '#123456', icon: 'square-terminal' },
      { codexProjectId: 'same-id', name: 'Dos', contextPath: root, color: '#654321', icon: 'palette' },
    ],
  }));

  await assert.rejects(() => buildInventory({ manifestPath, home: root }), /Duplicate Codex project ID/);
});
