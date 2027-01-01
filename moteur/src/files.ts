import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { promisify } from 'node:util';
import { AegisError } from './types.ts';

const run = promisify(execFile);
export const MAX_FILE_SIZE = 20 * 1024 * 1024;
/** Dossiers de dépendances ou de fabrication, sautés hors dépôt Git (dans un dépôt, .gitignore fait foi). */
const SKIPPED_DIRS = ['.git', 'node_modules', 'vendor', '.venv', 'venv', '__pycache__', '.dart_tool', '.gradle', '.next', '.nuxt'];

export interface SourceFile { path: string; text: string }
export interface FileSet {
  files: SourceFile[];
  /** Chemins (dossiers terminés par /) que les outils externes ne doivent pas parcourir. */
  skipped: string[];
  isGit: boolean;
  binary: number;
  tooLarge: string[];
  unreadable: string[];
  excluded: number;
  warnings: string[];
}

/** core.fsmonitor peut lancer un programme choisi par le dépôt analysé : on le neutralise. */
export async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
  return stdout;
}

async function walk(root: string, dir: string, out: string[], skipped: string[], unreadable: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, dir), { withFileTypes: true });
  } catch {
    if (!dir) throw new AegisError(`Impossible de lire le dossier ${root}`);
    unreadable.push(dir);
    return;
  }
  for (const entry of entries) {
    const path = dir + entry.name;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.includes(entry.name)) skipped.push(path + '/');
      else await walk(root, path + '/', out, skipped, unreadable);
    } else if (entry.isFile()) out.push(path);
  }
}

/** Décode en UTF-8, ou en UTF-16 quand le fichier l'annonce (fréquent sous Windows). `null` = fichier binaire. */
export function decode(buffer: Buffer): string | null {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le', 2);
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  if (buffer.subarray(0, 8192).includes(0)) return null;
  return buffer.toString('utf8');
}

/** `only` : liste déjà connue, pour une copie faite à partir d'un commit. */
export async function collectFiles(root: string, exclude: string[], only?: string[]): Promise<FileSet> {
  const set: FileSet = { files: [], skipped: [], isGit: false, binary: 0, tooLarge: [], unreadable: [], excluded: 0, warnings: [] };
  let paths: string[] = [];
  if (only) paths = [...only];
  else try {
    await git(root, ['rev-parse', '--is-inside-work-tree']);
    set.isGit = true;
  } catch (e) {
    if (existsSync(join(root, '.git'))) set.warnings.push(`Git n'a pas pu lire ce dépôt : .gitignore n'est pas pris en compte (${String((e as { stderr?: string }).stderr ?? e).split('\n')[0]}).`);
  }
  if (set.isGit) {
    const list = async (...args: string[]) => (await git(root, ['ls-files', '-z', ...args])).split('\0').filter(Boolean);
    paths = [...new Set(await list('--cached', '--others', '--exclude-standard'))];
    set.skipped = ['.git/', ...await list('--others', '--ignored', '--exclude-standard', '--directory')];
  } else if (!only) {
    await walk(root, '', paths, set.skipped, set.unreadable);
  }

  for (const path of paths.sort()) {
    if (exclude.some((glob) => matchesGlob(path, glob))) { set.excluded++; set.skipped.push(path); continue; }
    try {
      const info = await lstat(join(root, path));
      if (!info.isFile()) continue;
      if (info.size > MAX_FILE_SIZE) { set.tooLarge.push(path); set.skipped.push(path); continue; }
      const text = decode(await readFile(join(root, path)));
      if (text === null) set.binary++;
      else set.files.push({ path, text });
    } catch (e) {
      // Un fichier suivi par Git mais supprimé du disque n'est pas une erreur.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') set.unreadable.push(path);
    }
  }
  return set;
}
