import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { SourceFile } from './files.ts';

/**
 * Donne à un outil externe une copie des seuls fichiers utiles, effacée ensuite. Le projet n'est jamais modifié,
 * et ses propres fichiers de configuration ne peuvent ni désactiver des règles ni en ajouter.
 */
export async function withCopy<T>(files: SourceFile[], work: (folder: string, temp: string) => Promise<T>): Promise<T> {
  const temp = await mkdtemp(join(tmpdir(), 'aegis-')), folder = join(temp, 'projet');
  try {
    const made = new Set<string>();
    for (const { path, text } of files) {
      const target = join(folder, path), parent = dirname(target);
      if (!made.has(parent)) { await mkdir(parent, { recursive: true }); made.add(parent); }
      await writeFile(target, text);
    }
    return await work(folder, temp);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
