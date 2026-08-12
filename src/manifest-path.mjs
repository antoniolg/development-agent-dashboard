import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function resolveManifestPath({ appRoot, override }) {
  if (override) return resolve(override);

  const localManifestPath = join(appRoot, 'config', 'teams.local.json');
  try {
    await access(localManifestPath);
    return localManifestPath;
  } catch {
    return join(appRoot, 'config', 'teams.json');
  }
}
