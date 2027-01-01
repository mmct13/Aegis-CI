import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FileSet } from './files.ts';
import { maskSecret } from './mask.ts';
import { isPlaceholder } from './rules.ts';
import { toolPath } from './tools.ts';
import { AegisError, type RawFinding } from './types.ts';

const run = promisify(execFile);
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
    const { stdout } = await run(toolPath('gitleaks'), [mode, '.', '--config', config, '--report-format', 'json', '--report-path', '-', '--exit-code', '0', '--ignore-gitleaks-allow', '--no-banner', '--log-level', 'error'],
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
