import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { AgentEditError, contentVersion, updateAgentFile } from '../src/agents-editor.mjs';

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'agents-editor-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return join(root, 'AGENTS.md');
}

test('actualiza directamente el AGENTS.md cuando la versión coincide', async (context) => {
  const path = await fixture(context);
  await writeFile(path, '# Antes\n');

  const result = await updateAgentFile({
    path,
    content: '# Después\n',
    expectedVersion: contentVersion('# Antes\n'),
  });

  assert.equal(result.changed, true);
  assert.equal(await readFile(path, 'utf8'), '# Después\n');
  assert.equal(result.version, contentVersion('# Después\n'));
});

test('rechaza una edición basada en una versión obsoleta', async (context) => {
  const path = await fixture(context);
  await writeFile(path, '# Cambio externo\n');

  await assert.rejects(
    () => updateAgentFile({ path, content: '# Panel\n', expectedVersion: contentVersion('# Inicial\n') }),
    (error) => error instanceof AgentEditError && error.statusCode === 409,
  );
  assert.equal(await readFile(path, 'utf8'), '# Cambio externo\n');
});

test('no reescribe el archivo si el contenido no cambia', async (context) => {
  const path = await fixture(context);
  await writeFile(path, '# Igual\n');

  const result = await updateAgentFile({
    path,
    content: '# Igual\n',
    expectedVersion: contentVersion('# Igual\n'),
  });

  assert.equal(result.changed, false);
});
