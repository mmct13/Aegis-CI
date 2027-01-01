import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FileSet } from './files.ts';
import { maskSecret } from './mask.ts';
import { isPlaceholder } from './rules.ts';
import { AegisError, type RawFinding } from './types.ts';

const run = promisify(execFile);
export const GITLEAKS_VERSION = '8.30.1';
/** Archives officielles et leur empreinte SHA-256. À mettre à jour ensemble. */
const ARCHIVES: Record<string, [file: string, sha256: string]> = {
  'win32-x64': ['windows_x64.zip', 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e'],
  'win32-arm64': ['windows_arm64.zip', 'b95f5e4f5c425cedca7ee203d9afd29597e692c4924a12ed42f970537c72cc0f'],
  'linux-x64': ['linux_x64.tar.gz', '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb'],
  'linux-arm64': ['linux_arm64.tar.gz', 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080'],
  'darwin-x64': ['darwin_x64.tar.gz', 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709'],
  'darwin-arm64': ['darwin_arm64.tar.gz', 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5'],
};
const EXE = process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks';

export function gitleaksPath(): string {
  return join(process.env.AEGIS_HOME ?? join(homedir(), '.aegis'), 'outils', `gitleaks-${GITLEAKS_VERSION}`, EXE);
}
export const gitleaksInstalled = (): boolean => existsSync(gitleaksPath());

export async function installGitleaks(): Promise<string> {
  const target = gitleaksPath();
  if (existsSync(target)) return target;
  const archive = ARCHIVES[`${process.platform}-${process.arch}`];
  if (!archive) throw new AegisError(`Gitleaks n'existe pas pour ce système (${process.platform}-${process.arch}).`);
  const [name, expected] = archive;
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_${name}`;
  let body: Buffer;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`réponse ${response.status}`);
    body = Buffer.from(await response.arrayBuffer());
  } catch (e) {
    throw new AegisError(`Téléchargement de Gitleaks impossible : ${(e as Error).message}`);
  }
  if (createHash('sha256').update(body).digest('hex') !== expected) throw new AegisError('Le fichier Gitleaks reçu n\'a pas l\'empreinte attendue. Rien n\'a été installé.');

  const temp = await mkdtemp(join(tmpdir(), 'aegis-'));
  try {
    await writeFile(join(temp, name), body);
    // Le tar fourni avec Windows sait lire les .zip, pas celui de Git Bash.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    await run(tar, ['-xf', name, EXE], { cwd: temp, windowsHide: true });
    await mkdir(join(target, '..'), { recursive: true });
    // Copie puis renommage : une installation interrompue ne laisse pas de programme incomplet.
    await copyFile(join(temp, EXE), target + '.tmp');
    await chmod(target + '.tmp', 0o755);
    await rename(target + '.tmp', target);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return target;
}

const TITLES: [RegExp, string][] = [
  [/^stripe/, 'Une clé de paiement Stripe est écrite en clair'],
  [/^aws/, 'Une clé d\'accès Amazon (AWS) est écrite en clair'],
  [/^(github|gitlab)/, 'Un jeton d\'accès au code est écrit en clair'],
  [/^(gcp|google)/, 'Une clé Google est écrite en clair'],
  [/^slack/, 'Un accès Slack est écrit en clair'],
  [/^(openai|anthropic)/, 'Une clé de service d\'IA est écrite en clair'],
  [/^private-key/, 'Une clé privée est enregistrée dans le projet'],
  [/^jwt/, 'Un jeton de connexion (JWT) est écrit en clair'],
  [/^generic-api-key/, 'Une clé ou un mot de passe est écrit en clair'],
];
interface Leak { RuleID: string; File: string; StartLine: number; Secret: string; Commit: string }

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lance Gitleaks avec ses règles officielles, sans tenir compte d'une configuration fournie par le projet analysé. */
async function leaks(root: string, mode: 'dir' | 'git', skipped: string[]): Promise<Leak[]> {
  const temp = await mkdtemp(join(tmpdir(), 'aegis-'));
  try {
    const paths = skipped.map((p) => `'''^(?:\\./)?${escape(p).replaceAll("'", '.').replaceAll('/', '[\\\\/]')}${p.endsWith('/') ? '' : '$'}'''`);
    const config = join(temp, 'gitleaks.toml');
    await writeFile(config, `[extend]\nuseDefault = true\n${paths.length ? `[[allowlists]]\npaths = [\n${paths.join(',\n')}\n]\n` : ''}`);
    // Le résultat passe par la sortie standard : aucun secret en clair n'est écrit sur le disque.
    const { stdout } = await run(gitleaksPath(), [mode, '.', '--config', config, '--report-format', 'json', '--report-path', '-', '--exit-code', '0', '--ignore-gitleaks-allow', '--no-banner', '--log-level', 'error'],
      { cwd: root, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
    const parsed: unknown = JSON.parse(stdout);
    if (!Array.isArray(parsed)) throw new Error('réponse inattendue');
    // La règle générique prend parfois « CLE=votre-valeur » pour un secret : on écarte ces exemples.
    return (parsed as Leak[]).filter((l) => l.RuleID !== 'generic-api-key' || !isPlaceholder(l.Secret.replace(/^\w+=/, '')));
  } catch (e) {
    // Le message d'origine peut contenir des extraits : on n'en garde que la première ligne d'erreur.
    const detail = String((e as { stderr?: string }).stderr || (e as Error).message).split('\n')[0]!.slice(0, 200);
    throw new AegisError(`Gitleaks n'a pas terminé son analyse (${detail})`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function scanGitleaks(root: string, set: FileSet, history: boolean): Promise<RawFinding[]> {
  const byPath = new Map(set.files.map((f) => [f.path, f]));
  const toFinding = (leak: Leak, file: string, line: number): RawFinding => ({
    check: 'secrets', category: 'Secret', rule: leak.RuleID, severity: leak.RuleID === 'generic-api-key' ? 'important' : 'urgent',
    title: TITLES.find(([r]) => r.test(leak.RuleID))?.[1] ?? 'Un accès privé est écrit en clair', file, line, secrets: [leak.Secret], masked: maskSecret(leak.Secret),
  });
  const found: RawFinding[] = [];
  for (const leak of await leaks(root, 'dir', set.skipped)) {
    const file = byPath.get(leak.File.replaceAll('\\', '/').replace(/^\.\//, ''));
    if (file) found.push(toFinding(leak, file.path, leak.StartLine));
  }
  if (history && set.isGit) {
    const seen = new Set(found.flatMap((f) => f.secrets));
    for (const leak of await leaks(root, 'git', [])) {
      if (seen.has(leak.Secret)) continue;
      seen.add(leak.Secret);
      found.push({ ...toFinding(leak, leak.File, leak.StartLine), commit: leak.Commit.slice(0, 10) });
    }
  }
  return found;
}
