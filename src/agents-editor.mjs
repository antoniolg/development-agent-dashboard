import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

export const MAX_AGENTS_BYTES = 1024 * 1024;

export class AgentEditError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'AgentEditError';
    this.statusCode = statusCode;
  }
}

export function contentVersion(content) {
  return createHash('sha256').update(content).digest('hex');
}

export async function updateAgentFile({ path, content, expectedVersion }) {
  if (typeof content !== 'string') throw new AgentEditError('El contenido debe ser texto.', 400);
  if (Buffer.byteLength(content, 'utf8') > MAX_AGENTS_BYTES) {
    throw new AgentEditError('The content exceeds the 1 MB limit.', 413);
  }
  if (typeof expectedVersion !== 'string' || !/^[a-f0-9]{64}$/.test(expectedVersion)) {
    throw new AgentEditError('The file version is invalid.', 400);
  }

  const currentContent = await readFile(path, 'utf8');
  const currentVersion = contentVersion(currentContent);
  if (currentVersion !== expectedVersion) {
    throw new AgentEditError('The file changed outside the dashboard. Reload before saving.', 409);
  }

  if (currentContent === content) return { changed: false, version: currentVersion };

  await writeFile(path, content, 'utf8');
  return { changed: true, version: contentVersion(content) };
}
