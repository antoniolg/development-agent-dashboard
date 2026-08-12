import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FORBIDDEN_TARGET_NAMES = new Set(['', '.', '.agents', '.codex', '.system', 'skills']);

export class SkillDeleteError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'SkillDeleteError';
    this.statusCode = statusCode;
  }
}

export async function resolveSkillDeleteTarget(skill) {
  if (!skill?.path || !skill?.deletePath || !skill?.relativePath) {
    throw new SkillDeleteError('The skill does not have a valid deletion target.', 400);
  }
  if (skill.relativePath.includes('/.system/') || skill.relativePath.startsWith('.system/')) {
    throw new SkillDeleteError('System skills are protected.', 403);
  }

  if (FORBIDDEN_TARGET_NAMES.has(basename(skill.deletePath))) {
    throw new SkillDeleteError('El objetivo de borrado es demasiado amplio.', 403);
  }

  let metadata;
  let canonicalTarget;
  let canonicalSkill;
  try {
    metadata = await lstat(skill.deletePath);
    canonicalTarget = await realpath(skill.deletePath);
    canonicalSkill = await realpath(skill.path);
  } catch {
    throw new SkillDeleteError('La skill ya no existe o no es accesible.', 404);
  }

  if (!metadata.isDirectory() && !metadata.isSymbolicLink()) {
    throw new SkillDeleteError('The target is neither a skill folder nor a registered link.', 403);
  }
  if (canonicalTarget !== dirname(canonicalSkill)) {
    throw new SkillDeleteError('The registered folder no longer matches the inventoried SKILL.md.', 409);
  }
  return skill.deletePath;
}

export async function trashSkill(skill, trash = (target) => execFileAsync('/usr/bin/trash', [target])) {
  const target = await resolveSkillDeleteTarget(skill);
  await trash(target);
  return { trashed: true };
}
