import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildInventory } from './src/scanner.mjs';
import { AgentEditError, MAX_AGENTS_BYTES, updateAgentFile } from './src/agents-editor.mjs';
import { SkillDeleteError, trashSkill } from './src/skill-deleter.mjs';
import { SkillInstallError, installSkillFromGitHub } from './src/skill-installer.mjs';
import { resolveManifestPath } from './src/manifest-path.mjs';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const publicRoot = join(appRoot, 'public');
const lucideRoot = join(appRoot, 'node_modules', 'lucide', 'dist', 'esm');
const manifestPath = await resolveManifestPath({ appRoot, override: process.env.TEAMS_MANIFEST });
const port = Number.parseInt(process.env.PORT || '4317', 10);
const host = '127.0.0.1';

const staticFiles = new Map([
  ['/', join(publicRoot, 'index.html')],
  ['/app.js', join(publicRoot, 'app.js')],
  ['/favicon.png', join(publicRoot, 'favicon.png')],
  ['/styles.css', join(publicRoot, 'styles.css')],
  ['/vendor/lucide/createElement.mjs', join(lucideRoot, 'createElement.mjs')],
  ['/vendor/lucide/defaultAttributes.mjs', join(lucideRoot, 'defaultAttributes.mjs')],
  ['/vendor/lucide/icons/briefcase-business.mjs', join(lucideRoot, 'icons', 'briefcase-business.mjs')],
  ['/vendor/lucide/icons/external-link.mjs', join(lucideRoot, 'icons', 'external-link.mjs')],
  ['/vendor/lucide/icons/feather.mjs', join(lucideRoot, 'icons', 'feather.mjs')],
  ['/vendor/lucide/icons/file-text.mjs', join(lucideRoot, 'icons', 'file-text.mjs')],
  ['/vendor/lucide/icons/globe-2.mjs', join(lucideRoot, 'icons', 'earth.mjs')],
  ['/vendor/lucide/icons/graduation-cap.mjs', join(lucideRoot, 'icons', 'graduation-cap.mjs')],
  ['/vendor/lucide/icons/palette.mjs', join(lucideRoot, 'icons', 'palette.mjs')],
  ['/vendor/lucide/icons/refresh-cw.mjs', join(lucideRoot, 'icons', 'refresh-cw.mjs')],
  ['/vendor/lucide/icons/square-terminal.mjs', join(lucideRoot, 'icons', 'square-terminal.mjs')],
  ['/vendor/lucide/icons/trash-2.mjs', join(lucideRoot, 'icons', 'trash-2.mjs')],
]);

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
};

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(payload));
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function sourceIndex(inventory) {
  const entries = [inventory.manifest, ...inventory.applicableAgents, ...inventory.globalSkills];
  for (const team of inventory.teams) {
    if (team.agents) entries.push(team.agents);
    entries.push(...team.skills);
  }
  return new Map(entries.map((entry) => [entry.sourceId, entry.path]));
}

function agentIndex(inventory) {
  const agents = [...inventory.applicableAgents];
  for (const team of inventory.teams) {
    if (team.agents) agents.push(team.agents);
  }
  return new Map(agents.map((agent) => [agent.sourceId, agent.path]));
}

function skillIndex(inventory) {
  const skills = [...inventory.globalSkills];
  for (const team of inventory.teams) skills.push(...team.skills);
  return new Map(skills.map((skill) => [skill.sourceId, skill]));
}

async function readJsonBody(request) {
  if (request.headers['content-type'] !== 'application/json') {
    throw new AgentEditError('Content-Type debe ser application/json.', 415);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_AGENTS_BYTES + 4096) throw new AgentEditError('The request is too large.', 413);
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AgentEditError('The JSON body is invalid.', 400);
  }
}

async function handleAgentUpdate(request, url, response) {
  if (request.headers.origin !== `http://${host}:${port}`) {
    return sendJson(response, 403, { error: 'Origin not allowed.' });
  }

  const inventory = await buildInventory({ manifestPath });
  const sourceId = url.pathname.slice('/api/agents/'.length);
  const candidate = agentIndex(inventory).get(sourceId);
  if (!candidate || await safeSourcePath(sourceId, inventory) !== candidate) {
    return sendJson(response, 403, { error: 'The file is not an editable AGENTS.md in the current inventory.' });
  }

  const body = await readJsonBody(request);
  const result = await updateAgentFile({
    path: candidate,
    content: body.content,
    expectedVersion: body.expectedVersion,
  });
  sendJson(response, 200, result);
}

async function handleSkillDelete(request, url, response) {
  if (request.headers.origin !== `http://${host}:${port}`) {
    return sendJson(response, 403, { error: 'Origin not allowed.' });
  }

  const inventory = await buildInventory({ manifestPath });
  const sourceId = url.pathname.slice('/api/skills/'.length);
  const skill = skillIndex(inventory).get(sourceId);
  if (!skill) return sendJson(response, 403, { error: 'The skill is not part of the current inventory.' });

  sendJson(response, 200, await trashSkill(skill));
}

async function handleSkillInstall(request, response) {
  if (request.headers.origin !== `http://${host}:${port}`) {
    return sendJson(response, 403, { error: 'Origin not allowed.' });
  }

  const body = await readJsonBody(request);
  const inventory = await buildInventory({ manifestPath });
  const result = await installSkillFromGitHub({
    url: body.url,
    scope: body.scope,
    inventory,
  });
  sendJson(response, 201, result);
}

async function safeSourcePath(sourceId, inventory) {
  const candidate = sourceIndex(inventory).get(sourceId);
  if (!candidate) return null;
  const canonical = await realpath(candidate);
  return canonical === candidate ? candidate : null;
}

async function handleSource(url, response) {
  const inventory = await buildInventory({ manifestPath });
  const sourceId = url.pathname.slice('/view/'.length);
  const candidate = await safeSourcePath(sourceId, inventory);
  if (!candidate) {
    return sendJson(response, 403, { error: 'The file is not part of the current inventory.' });
  }

  const metadata = await stat(candidate);
  if (!metadata.isFile() || metadata.size > 1024 * 1024) {
    return sendJson(response, 413, { error: 'The file cannot be displayed.' });
  }

  const body = await readFile(candidate, 'utf8');
  response.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Local source</title><style>body{margin:0;padding:24px;background:#0d1110;color:#edf3f0;font:14px/1.6 ui-monospace,monospace}a{color:#62d9c7}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><a href="/">← Back to dashboard</a><pre>${escapeHtml(body)}</pre></body></html>`);
}

async function handleStatic(pathname, response) {
  const filePath = staticFiles.get(pathname);
  if (!filePath) return false;
  response.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
    'Content-Type': contentTypes[extname(filePath)],
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(filePath).pipe(response);
  return true;
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${host}:${port}`);
    if (request.method === 'PUT' && url.pathname.startsWith('/api/agents/')) {
      return await handleAgentUpdate(request, url, response);
    }
    if (request.method === 'DELETE' && url.pathname.startsWith('/api/skills/')) {
      return await handleSkillDelete(request, url, response);
    }
    if (request.method === 'POST' && url.pathname === '/api/skills/install') {
      return await handleSkillInstall(request, response);
    }
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method not allowed.' });

    if (url.pathname === '/api/inventory') {
      return sendJson(response, 200, await buildInventory({ manifestPath }));
    }
    if (url.pathname.startsWith('/view/')) return await handleSource(url, response);
    if (await handleStatic(url.pathname, response)) return;
    sendJson(response, 404, { error: 'Not found.' });
  } catch (error) {
    if (error instanceof AgentEditError) return sendJson(response, error.statusCode, { error: error.message });
    if (error instanceof SkillDeleteError) return sendJson(response, error.statusCode, { error: error.message });
    if (error instanceof SkillInstallError) return sendJson(response, error.statusCode, { error: error.message });
    sendJson(response, 500, { error: 'Could not load the inventory.', detail: error.message });
  }
});

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`);
}

server.listen(port, host, () => {
  console.log(`Dashboard available at http://${host}:${port}`);
  console.log(`Manifest: ${manifestPath}`);
});
