import { execFile } from 'node:child_process';
import { access, mkdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DEFAULT_INSTALLER = join(
  homedir(),
  '.codex',
  'skills',
  '.system',
  'skill-installer',
  'scripts',
  'install-skill-from-github.py',
);
const activeInstalls = new Set();

export class SkillInstallError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'SkillInstallError';
    this.statusCode = statusCode;
  }
}

export function validateGitHubSkillUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new SkillInstallError('The GitHub URL is invalid.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SkillInstallError('The GitHub URL is invalid.');
  }

  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash) {
    throw new SkillInstallError('Use an HTTPS github.com URL without query parameters or fragments.');
  }

  let segments;
  try {
    segments = url.pathname.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));
  } catch {
    throw new SkillInstallError('The skill path is not encoded correctly.');
  }
  if (segments.length < 5 || segments[2] !== 'tree') {
    throw new SkillInstallError('The URL must point to a skill folder: github.com/owner/repo/tree/ref/path.');
  }
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\') || segment.includes('\0'))) {
    throw new SkillInstallError('The skill path contains disallowed segments.');
  }

  return {
    name: segments.at(-1),
    url: url.toString(),
  };
}

function isWithin(parent, candidate) {
  const nested = relative(parent, candidate);
  return nested && nested !== '..' && !nested.startsWith(`..${sep}`) && !isAbsolute(nested);
}

async function uniqueCanonicalDestinations(destinations) {
  await Promise.all(destinations.map((destination) => mkdir(destination, { recursive: true })));
  const canonical = await Promise.all(destinations.map((destination) => realpath(destination)));
  return [...new Set(canonical)];
}

export async function resolveInstallDestinations({ scope, inventory, home = homedir() }) {
  if (scope === 'global') {
    return uniqueCanonicalDestinations([
      join(resolve(home), '.codex', 'skills'),
      join(resolve(home), '.agents', 'skills'),
    ]);
  }

  const team = inventory.teams.find((candidate) => candidate.codexProjectId === scope);
  if (!team || !team.available) throw new SkillInstallError('The destination agent is unavailable.', 404);
  const contextPath = await realpath(team.contextPath);
  const destination = join(contextPath, '.agents', 'skills');
  if (!isWithin(contextPath, destination)) throw new SkillInstallError('The configured destination is unsafe.', 403);
  return uniqueCanonicalDestinations([destination]);
}

async function defaultRunner({ scriptPath, url, destination }) {
  return execFileAsync('/usr/bin/python3', [scriptPath, '--url', url, '--dest', destination], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 120_000,
  });
}

export async function installSkillFromGitHub({
  url,
  scope,
  inventory,
  home = homedir(),
  installerScript = process.env.SKILL_INSTALLER_SCRIPT || DEFAULT_INSTALLER,
  runner = defaultRunner,
}) {
  const source = validateGitHubSkillUrl(url);
  const installedSkills = scope === 'global'
    ? inventory.globalSkills || []
    : inventory.teams.find((team) => team.codexProjectId === scope)?.skills || [];
  if (installedSkills.some((skill) => skill.name === source.name || basename(skill.deletePath || '') === source.name)) {
    throw new SkillInstallError(`The ${source.name} skill already exists at the destination.`, 409);
  }
  await access(installerScript, constants.R_OK).catch(() => {
    throw new SkillInstallError('The local Codex skill installer could not be found.', 503);
  });
  const destinations = await resolveInstallDestinations({ scope, inventory, home });
  const installKey = `${destinations.join('\0')}\0${source.name}`;
  if (activeInstalls.has(installKey)) throw new SkillInstallError('This skill is already being installed.', 409);
  for (const destination of destinations) {
    await access(join(destination, source.name), constants.F_OK).then(() => {
      throw new SkillInstallError(`The ${source.name} skill already exists at the destination.`, 409);
    }).catch((error) => {
      if (error instanceof SkillInstallError) throw error;
      if (error.code !== 'ENOENT') throw error;
    });
  }

  activeInstalls.add(installKey);
  try {
    const messages = [];
    for (const destination of destinations) {
      const result = await runner({ scriptPath: installerScript, url: source.url, destination });
      if (result.stdout?.trim()) messages.push(result.stdout.trim());
    }
    return {
      installed: true,
      name: source.name,
      scope,
      destinations: destinations.length,
      message: messages.join('\n') || `${source.name} skill installed.`,
    };
  } catch (error) {
    if (error.killed || error.signal === 'SIGTERM') throw new SkillInstallError('The installation exceeded the time limit.', 504);
    const detail = String(error.stderr || error.stdout || error.message || '').trim().split('\n').at(-1);
    throw new SkillInstallError(detail || 'The skill could not be installed.', 422);
  } finally {
    activeInstalls.delete(installKey);
  }
}
