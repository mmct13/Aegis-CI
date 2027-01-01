import { execFile } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import type { FileSet } from './files.ts';
import { DEV_FILE } from './rules.ts';
import { withCopy } from './temp.ts';
import { toolPath } from './tools.ts';
import { AegisError, type RawFinding, type Severity } from './types.ts';

const run = promisify(execFile);
const RULES = join(import.meta.dirname, '..', 'regles');
const COVERED = /\.(?:[cm]?[jt]sx?|php|py)$/i;
const MINIFIED = /\.min\.[cm]?js$|\.d\.ts$/i;
const OTHER_LANGUAGES: [RegExp, string][] = [
  [/\.dart$/, 'Dart'], [/\.java$/, 'Java'], [/\.kts?$/, 'Kotlin'], [/\.cs$/, 'C#'], [/\.go$/, 'Go'], [/\.rb$/, 'Ruby'], [/\.rs$/, 'Rust'], [/\.swift$/, 'Swift'], [/\.(?:c|cc|cpp|h|hpp)$/, 'C/C++'], [/\.vue$/, 'Vue'], [/\.svelte$/, 'Svelte'],
];

interface RuleInfo { titre: string; pourquoi: string; corriger: string[]; gravite: Severity }
export interface CheckOutput { findings: RawFinding[]; problems: string[]; concerned: boolean; /** À savoir, sans rendre l'analyse incomplète. */ notes?: string[] }

/** Lit les règles : nos explications d'un côté, de l'autre ce qu'Opengrep doit recevoir. */
export async function loadRules(): Promise<{ info: Map<string, RuleInfo>; rules: object[] }> {
  const info = new Map<string, RuleInfo>(), rules: object[] = [];
  for (const file of await readdir(RULES))
    for (const { metadata, ...rule } of parse(await readFile(join(RULES, file), 'utf8')).rules) { info.set(rule.id, metadata); rules.push(rule); }
  return { info, rules };
}

export async function scanCode(set: FileSet): Promise<CheckOutput> {
  const files = set.files.filter((f) => COVERED.test(f.path) && !MINIFIED.test(f.path));
  const other = OTHER_LANGUAGES.filter(([r]) => set.files.some((f) => r.test(f.path))).map(([, name]) => name);
  const problems = other.length ? [`${other.join(', ')} non pris en charge`] : [];
  if (!files.length) return { findings: [], problems, concerned: other.length > 0 };

  const { info: infos, rules } = await loadRules();
  const output = await withCopy(files, async (folder, temp) => {
    // Un fichier vide remplace la liste d'Opengrep, qui saute d'office les dossiers de tests.
    await writeFile(join(folder, '.semgrepignore'), '');
    // Écrites en JSON, sans les raccourcis YAML (&, *) qu'Opengrep ne comprend pas.
    const config = join(temp, 'regles.json');
    await writeFile(config, JSON.stringify({ rules }));
    try {
      const { stdout } = await run(toolPath('opengrep'), ['scan', '--config', config, '--json', '--quiet', '--no-git-ignore', '--disable-nosem', '--timeout', '20', '--max-target-bytes', '5000000', '.'],
        { cwd: folder, maxBuffer: 512 * 1024 * 1024, windowsHide: true, timeout: 15 * 60_000 });
      return JSON.parse(stdout) as { results: any[]; errors: any[]; paths: { scanned: string[] } };
    } catch (e) {
      throw new AegisError(`Opengrep n'a pas terminé son analyse (${String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0]!.slice(0, 200)})`);
    }
  });
  const clean = (path: string): string => path.replaceAll('\\', '/').replace(/^\.\//, '');
  const fatal = output.errors.find((e) => /rule|config|yaml/i.test(String(e.type)));
  if (fatal) throw new AegisError(`Une règle de code est invalide (${String(fatal.message).split('\n')[0]!.slice(0, 200)})`);
  const scanned = new Set(output.paths.scanned.map(clean));
  const failed = new Set([...files.filter((f) => f.text.trim() && !scanned.has(f.path)).map((f) => f.path), ...output.errors.filter((e) => e.path && !/partial/i.test(JSON.stringify(e.type))).map((e) => clean(e.path))]);
  if (failed.size) problems.push(`${failed.size} fichier${failed.size > 1 ? 's' : ''} de code non analysé${failed.size > 1 ? 's' : ''} (${[...failed].slice(0, 3).join(', ')}${failed.size > 3 ? '…' : ''})`);

  const partial = new Set(output.errors.filter((e) => e.path && !failed.has(clean(e.path))).map((e) => clean(e.path)));
  const notes = partial.size ? [`Code lu en partie seulement, à cause d'une écriture inhabituelle : ${[...partial].slice(0, 3).join(', ')}${partial.size > 3 ? '…' : ''}.`] : [];

  const findings = new Map<string, RawFinding>();
  for (const r of output.results) {
    const rule = String(r.check_id).split('.').at(-1)!, info = infos.get(rule);
    if (!info) throw new AegisError(`Règle inconnue : ${rule}`);
    const file = clean(r.path), line = r.start.line as number;
    // Dans un test, une requête assemblée sans donnée extérieure est courante et sans risque.
    if (DEV_FILE.test(file) && rule.endsWith('-assemble')) continue;
    findings.set(`${file}:${line}:${rule}`, { check: 'code', category: 'Code', rule, severity: DEV_FILE.test(file) ? 'mineur' : info.gravite, title: info.titre, file, line, secrets: [], masked: '', why: info.pourquoi, fix: info.corriger });
  }
  // « Assemblée avec une variable » ne dit rien de plus quand on sait déjà que la valeur vient de l'extérieur.
  for (const [key, f] of findings) {
    const stronger = { 'js-sql-assemble': 'js-injection-sql', 'js-commande-assemblee': 'js-commande', 'py-sql-assemble': 'py-injection-sql', 'py-commande-assemblee': 'py-commande' }[f.rule];
    if (stronger && findings.has(`${f.file}:${f.line}:${stronger}`)) findings.delete(key);
  }
  return { findings: [...findings.values()], problems, concerned: true, notes };
}
