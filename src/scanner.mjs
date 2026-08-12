import { access, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { contentVersion } from './agents-editor.mjs';

const SKIP_DIRECTORIES = new Set([
  '.git', '.next', '.venv', 'build', 'coverage', 'dist', 'node_modules',
  'target', 'test-results', 'tmp', 'vendor', 'venv',
]);
const SKILL_CONVENTIONS = [
  { parts: ['skills'], label: 'skills/' },
  { parts: ['.agents', 'skills'], label: '.agents/skills/' },
  { parts: ['.codex', 'skills'], label: '.codex/skills/' },
  { parts: ['.claude', 'skills'], label: '.claude/skills/' },
  { parts: ['.cursor', 'skills'], label: '.cursor/skills/' },
];
const GLOBAL_SKILL_CONVENTIONS = [
  { parts: ['.codex', 'skills'], label: '~/.codex/skills/' },
  { parts: ['.agents', 'skills'], label: '~/.agents/skills/' },
];
const ICON_PATTERN = /^[a-z][a-z0-9-]*$/;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function validateManifest(manifest, manifestPath) {
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.teams) || manifest.teams.length === 0) {
    throw new Error(`Invalid manifest: ${manifestPath}`);
  }

  const ids = new Set();
  const names = new Set();
  return manifest.teams.map((team, index) => {
    const label = `teams[${index}]`;
    if (!team || typeof team !== 'object') throw new Error(`${label} must be an object.`);
    for (const field of ['codexProjectId', 'name', 'contextPath', 'color', 'icon']) {
      if (typeof team[field] !== 'string' || !team[field].trim()) throw new Error(`${label}.${field} is required.`);
    }
    if (!isAbsolute(team.contextPath)) throw new Error(`${label}.contextPath must be an absolute path.`);
    if (!COLOR_PATTERN.test(team.color)) throw new Error(`${label}.color must use #RRGGBB.`);
    if (!ICON_PATTERN.test(team.icon)) throw new Error(`${label}.icon is invalid.`);
    if (ids.has(team.codexProjectId)) throw new Error(`Duplicate Codex project ID: ${team.codexProjectId}`);
    if (names.has(team.name)) throw new Error(`Duplicate team name: ${team.name}`);
    ids.add(team.codexProjectId);
    names.add(team.name);
    return { ...team, contextPath: resolve(team.contextPath) };
  });
}

async function loadManifest(manifestPath) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read manifest ${manifestPath}: ${error.message}`);
  }
  return validateManifest(manifest, manifestPath);
}

async function findSkillRoots(contextPath) {
  const roots = await Promise.all(SKILL_CONVENTIONS.map(async (convention) => {
    const path = join(contextPath, ...convention.parts);
    return (await isDirectory(path)) ? { path, convention: convention.label } : null;
  }));
  return roots.filter(Boolean);
}

async function findSkillFiles(skillRoot, maxDepth = 4) {
  const files = [];

  async function visit(current, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }

    const nested = [];
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isFile() && entry.name === 'SKILL.md') files.push(path);
      if (entry.isDirectory() && !SKIP_DIRECTORIES.has(entry.name)) nested.push(path);
    }
    await Promise.all(nested.map((path) => visit(path, depth + 1)));
  }

  await visit(skillRoot, 0);
  return files;
}

async function findGlobalSkillFiles(skillRoot, maxDepth = 4) {
  const files = [];
  const visitedDirectories = new Set();

  async function visit(current, relativeParts, depth) {
    if (depth > maxDepth) return;

    let canonicalDirectory;
    let entries;
    try {
      canonicalDirectory = await realpath(current);
      if (visitedDirectories.has(canonicalDirectory)) return;
      if (!(await stat(canonicalDirectory)).isDirectory()) return;
      visitedDirectories.add(canonicalDirectory);
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const entryPath = join(current, entry.name);
      let metadata;
      try {
        metadata = await stat(entryPath);
      } catch {
        continue;
      }

      if (metadata.isFile() && entry.name === 'SKILL.md') {
        files.push({
          path: await realpath(entryPath),
          registrationPath: dirname(entryPath),
          relativePath: [...relativeParts, entry.name].join('/'),
        });
      }
      if (metadata.isDirectory() && !SKIP_DIRECTORIES.has(entry.name)) {
        await visit(entryPath, [...relativeParts, entry.name], depth + 1);
      }
    }
  }

  await visit(skillRoot, [], 0);
  return files;
}

function unquote(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseSkillMetadata(content, path) {
  const fallbackName = basename(dirname(path));
  if (!content.startsWith('---\n')) return { name: fallbackName, description: '' };
  const end = content.indexOf('\n---', 4);
  if (end === -1) return { name: fallbackName, description: '' };

  const fields = {};
  for (const line of content.slice(4, end).split('\n')) {
    const match = line.match(/^([a-zA-Z0-9_-]+):\s*(.+)$/);
    if (match) fields[match[1]] = unquote(match[2]);
  }
  return { name: fields.name || fallbackName, description: fields.description || '' };
}

function displayPath(path, basePath = null) {
  if (basePath && (path === basePath || path.startsWith(`${basePath}${sep}`))) return relative(basePath, path) || '.';
  return path.startsWith(`${homedir()}${sep}`) ? path.replace(homedir(), '~') : path;
}

function sourceId(path) {
  return createHash('sha256').update(path).digest('hex').slice(0, 24);
}

async function describeTextFile(path, basePath, extra = {}) {
  const content = await readFile(path, 'utf8');
  return {
    path,
    sourceId: sourceId(path),
    relativePath: displayPath(path, basePath),
    content,
    version: contentVersion(content),
    ...extra,
  };
}

async function describeTeam(team) {
  if (!(await isDirectory(team.contextPath))) {
    return { ...team, available: false, agents: null, skills: [], warning: 'The configured scope does not exist or is not accessible.' };
  }

  const contextPath = await realpath(team.contextPath);
  const agentsPath = join(contextPath, 'AGENTS.md');
  const skills = [];
  for (const skillRoot of await findSkillRoots(contextPath)) {
    for (const skillPath of await findSkillFiles(skillRoot.path)) {
      const content = await readFile(skillPath, 'utf8');
      skills.push({
        ...parseSkillMetadata(content, skillPath),
        convention: skillRoot.convention,
        deletePath: dirname(skillPath),
        deletable: true,
        path: skillPath,
        sourceId: sourceId(skillPath),
        relativePath: displayPath(skillPath, contextPath),
      });
    }
  }
  skills.sort((left, right) => left.name.localeCompare(right.name, 'es'));

  return {
    ...team,
    contextPath,
    displayPath: displayPath(contextPath),
    available: true,
    agents: await exists(agentsPath) ? await describeTextFile(agentsPath, contextPath) : null,
    skills,
    warning: null,
  };
}

async function globalAgents(home) {
  const path = join(home, '.codex', 'AGENTS.md');
  return (await exists(path)) ? [await describeTextFile(await realpath(path), null, { scope: 'Codex global' })] : [];
}

async function globalSkills(home) {
  const canonicalRoots = new Set();
  const skills = [];

  for (const convention of GLOBAL_SKILL_CONVENTIONS) {
    const configuredRoot = join(home, ...convention.parts);
    if (!(await isDirectory(configuredRoot))) continue;

    const canonicalRoot = await realpath(configuredRoot);
    if (canonicalRoots.has(canonicalRoot)) continue;
    canonicalRoots.add(canonicalRoot);

    for (const skillFile of await findGlobalSkillFiles(canonicalRoot)) {
      if (skillFile.relativePath.startsWith('.system/')) continue;
      const content = await readFile(skillFile.path, 'utf8');
      skills.push({
        ...parseSkillMetadata(content, skillFile.path),
        convention: convention.label,
        deletePath: skillFile.registrationPath,
        deletable: true,
        path: skillFile.path,
        sourceId: sourceId(skillFile.path),
        relativePath: `${convention.label}${skillFile.relativePath}`,
      });
    }
  }

  skills.sort((left, right) => left.name.localeCompare(right.name, 'es'));
  return skills;
}

export async function buildInventory({ manifestPath, home = homedir() }) {
  const canonicalManifestPath = await realpath(resolve(manifestPath));
  const teamDefinitions = await loadManifest(canonicalManifestPath);
  const [teams, applicableAgents, availableGlobalSkills] = await Promise.all([
    Promise.all(teamDefinitions.map(describeTeam)),
    globalAgents(home),
    globalSkills(home),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    manifest: await describeTextFile(canonicalManifestPath, dirname(canonicalManifestPath)),
    applicableAgents,
    globalSkills: availableGlobalSkills,
    teams,
    summary: {
      teams: teams.length,
      availableContexts: teams.filter((team) => team.available).length,
      localAgents: teams.filter((team) => team.agents).length,
      localSkills: teams.reduce((total, team) => total + team.skills.length, 0),
      globalSkills: availableGlobalSkills.length,
    },
  };
}
