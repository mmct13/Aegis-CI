import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataKind } from './config.ts';
import { loadConfig } from './config.ts';
import { clean } from './mask.ts';
import { reaches, scan } from './scan.ts';
import { isDependencyFile } from './trivy.ts';
import { AegisError, type Finding, type ScanResult, type Severity } from './types.ts';

export interface CommitCheck {
  files: number;
  /** Problèmes ajoutés par ce commit, au moins aussi graves que le seuil. */
  blocking: Finding[];
  /** Ce qui n'a pas pu être vérifié. */
  unchecked: string[];
}
export interface GuardOptions { threshold?: Severity; without?: DataKind[]; env?: NodeJS.ProcessEnv }

/** Un filtre LFS téléchargerait de gros fichiers à chaque commit. */
const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false'];

function git(cwd: string, env: NodeJS.ProcessEnv, args: string[], input = ''): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn('git', [...SAFE, ...args], { cwd, env, windowsHide: true }), out: Buffer[] = [], errors: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => errors.push(c));
    child.on('error', fail);
    child.stdin.on('error', () => {});
    child.on('close', (code) => (code ? fail(new AegisError(`Git n'a pas répondu (${Buffer.concat(errors).toString().trim().split('\n')[0]})`)) : done(Buffer.concat(out).toString())));
    child.stdin.end(input);
  });
}

/** Lignes ajoutées, par fichier, d'après un « git diff -U0 ». Les lignes sont comptées pour qu'un contenu ne puisse pas imiter un en-tête. */
export function addedLines(diff: string): Map<string, Set<number>> {
  const added = new Map<string, Set<number>>(), lines = diff.split('\n');
  let current: Set<number> | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!, hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      const removed = Number(hunk[1] ?? 1), start = Number(hunk[2]), count = Number(hunk[3] ?? 1);
      for (let n = 0; n < count; n++) current?.add(start + n);
      for (let left = removed + count; left > 0; i++) if (!lines[i + 1]?.startsWith('\\')) left--;
    } else if (line.startsWith('+++ ')) {
      let path = line.slice(4).replace(/\t$/, '');
      if (path.startsWith('"')) path = path.slice(1, -1).replace(/\\(["\\])/g, '$1');
      current = new Set();
      added.set(path.replace(/^b\//, ''), current);
    }
  }
  return added;
}

/** Vérifie ce qui va être enregistré par le commit : le contenu de l'index, pas celui du dossier. */
export async function checkCommit(folder: string, options: GuardOptions = {}): Promise<CommitCheck> {
  // Pendant un commit, Git désigne son index par des variables d'environnement, à garder pour ces commandes-ci seulement.
  const env = options.env ?? process.env;
  const root = (await git(folder, env, ['rev-parse', '--show-toplevel'])).trim();
  const diffOptions = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--diff-filter=ACMRT'];
  const status = (await git(root, env, [...diffOptions, '--name-status', '-z'])).split('\0');
  const changed: string[] = [], before: string[] = [];
  for (let i = 0; status[i]; ) {
    const moved = /^[RC]/.test(status[i]!), from = status[i + 1]!, to = moved ? status[i + 2]! : from;
    changed.push(to);
    before.push(from);
    i += moved ? 3 : 2;
  }
  if (!changed.length) return { files: 0, blocking: [], unchecked: [] };
  const threshold = loadConfig(root, options.threshold).threshold;

  const temp = await mkdtemp(join(tmpdir(), 'aegis-'));
  try {
    const analyse = async (name: string, wanted: string[], from: NodeJS.ProcessEnv): Promise<ScanResult | undefined> => {
      const known = new Set((await git(root, from, ['ls-files', '-z'])).split('\0').filter(Boolean));
      // Une dépendance ne se comprend qu'avec les autres fichiers de versions.
      const files = [...new Set([...wanted, ...(wanted.some(isDependencyFile) ? [...known].filter(isDependencyFile) : [])])].filter((f) => known.has(f));
      if (!files.length) return undefined;
      const copy = join(temp, name);
      await git(root, from, ['checkout-index', '-z', '--stdin', '-f', `--prefix=${copy.replaceAll('\\', '/')}/`], files.join('\0') + '\0');
      // Les réglages sont ceux du dossier : un problème tout juste ignoré dans l'application ne doit plus bloquer.
      if (existsSync(join(root, 'aegis.yaml'))) await copyFile(join(root, 'aegis.yaml'), join(copy, 'aegis.yaml'));
      return scan(copy, { only: files, ...(options.without && { without: options.without }) });
    };
    const after = await analyse('apres', changed, env);
    if (!after) return { files: 0, blocking: [], unchecked: [] };
    const unchecked = [...after.checks.filter((c) => c.reason).map((c) => `${c.name} : ${c.reason}`), ...after.files.tooLarge.map((f) => `${f} : trop gros`)];
    const serious = after.findings.filter((f) => reaches([f], threshold));
    if (!serious.length) return { files: changed.length, blocking: [], unchecked };

    const added = addedLines(await git(root, env, [...diffOptions, '-U0', '--src-prefix=a/', '--dst-prefix=b/']));
    const isAdded = (f: Finding): boolean => [f, ...f.also].some((p) => added.get(p.file)?.has(p.line));
    const blocking = serious.filter(isAdded), others = serious.filter((f) => !isAdded(f));
    // Hors des lignes ajoutées, un problème est nouveau s'il n'existait pas dans la version précédente.
    if (others.length) {
      const old = { ...env, GIT_INDEX_FILE: join(temp, 'index') };
      const hasHistory = await git(root, env, ['rev-parse', '-q', '--verify', 'HEAD']).then(() => true, () => false);
      if (hasHistory) await git(root, old, ['read-tree', 'HEAD']);
      const key = (f: Finding): string => [f.rule, f.severity, f.title, f.excerpt].join('\0');
      const known = new Set((hasHistory ? (await analyse('avant', before, old))?.findings ?? [] : []).map(key));
      blocking.push(...others.filter((f) => !known.has(key(f))));
    }
    return { files: changed.length, blocking, unchecked };
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

const n = (count: number, word: string): string => `${count} ${word.split(' ').map((w) => (count > 1 ? w + 's' : w)).join(' ')}`;
export function renderCommit(check: CommitCheck): string {
  const { blocking, unchecked } = check, out: string[] = [];
  if (blocking.length) {
    out.push('', `Commit bloqué : ${n(blocking.length, 'problème')}`, '');
    for (const f of blocking.slice(0, 5)) out.push(f.title, `  ${f.file}, ligne ${f.line}${f.excerpt ? `  (${f.excerpt.slice(0, 100)})` : ''}`, `  ${f.fix[0]}`, `  Identifiant : ${f.id}`, '');
    if (blocking.length > 5) out.push(`Et ${n(blocking.length - 5, 'autre')}.`, '');
    out.push('Corrige, puis relance le commit. Une fausse alerte ? Ouvre Aegis, ou ajoute ceci à aegis.yaml :', 'ignorer:', `  - id: "${blocking[0]!.id}"`, '    raison: explique pourquoi', '');
  } else if (check.files) out.push(`Aegis : ${n(check.files, 'fichier')} ${check.files > 1 ? 'vérifiés' : 'vérifié'}, rien de dangereux ajouté.`);
  for (const line of unchecked) out.push(`Aegis, non vérifié : ${clean(line)}`);
  return out.join('\n') + (out.length ? '\n' : '');
}
