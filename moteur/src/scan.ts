import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { advise } from './advice.ts';
import { loadConfig, type Config } from './config.ts';
import { collectFiles, git } from './files.ts';
import { gitleaksInstalled, scanGitleaks } from './gitleaks.ts';
import { clean, excerpt, maskSecret } from './mask.ts';
import { scanFile } from './rules.ts';
import { AegisError, SEVERITIES, type CheckId, type CheckResult, type Finding, type RawFinding, type ScanResult, type Severity } from './types.ts';

export interface ScanOptions {
  /** Cherche aussi les secrets retirés des fichiers mais encore présents dans l'historique Git. */
  history?: boolean;
  onProgress?: (step: 'fichiers' | CheckId) => void;
}

export function gradeOf(findings: { severity: Severity }[]): string {
  const n = (s: Severity): number => findings.filter((f) => f.severity === s).length;
  return n('urgent') > 2 ? 'E' : n('urgent') ? 'D' : n('important') > 1 ? 'C' : findings.length ? 'B' : 'A';
}

/** Vrai si le résultat contient un problème au moins aussi grave que le seuil. */
export function reaches(findings: { severity: Severity }[], threshold: Severity): boolean {
  return findings.some((f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf(threshold));
}

/** Les règles qui nomment le service concerné passent avant les règles générales, puis avant les nôtres. */
const rank = (rule: string): number => (['mot-de-passe', 'mot-de-passe-par-defaut', 'connexion', 'cle-privee'].includes(rule) ? 3 : rule === 'generic-api-key' ? 2 : rule.startsWith('curl-') ? 1 : 0);
const isKey = (rule: string): boolean => rule === 'private-key' || rule === 'cle-privee';

/** Une même valeur vue par plusieurs règles ne compte qu'une fois. L'ordre est fixe, car Gitleaks répond dans un ordre variable. */
function dedupe(raw: RawFinding[]): RawFinding[] {
  const kept: RawFinding[] = [];
  for (const f of raw.toSorted((a, b) => rank(a.rule) - rank(b.rule) || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) || a.line - b.line)) {
    const twin = f.secrets.length > 0 && kept.some((k) => k.check === f.check && k.file === f.file && !k.commit && !f.commit && Math.abs(k.line - f.line) <= 1
      && ((isKey(k.rule) && isKey(f.rule)) || k.secrets.some((a) => f.secrets.some((b) => a.includes(b) || b.includes(a)))));
    if (!twin) kept.push(f);
  }
  return kept;
}

/** Transforme les résultats bruts en résultats affichables : c'est ici que les valeurs en clair disparaissent. */
function publish(raw: RawFinding[], texts: Map<string, string[]>): Finding[] {
  const pairs = new Map<string, [string, string][]>();
  for (const f of raw) {
    const list = pairs.get(f.file) ?? [];
    for (const s of f.secrets) if (s) list.push([s, s === f.secrets[0] ? f.masked : maskSecret(s)]);
    pairs.set(f.file, list);
  }
  for (const list of pairs.values()) list.sort((a, b) => b[0].length - a[0].length);
  const occurrences = new Map<string, number>();
  return raw.map((f) => {
    const line = f.commit || f.rule === 'fichier-env' ? undefined : texts.get(f.file)?.[f.line - 1];
    const shown = line === undefined ? f.masked : excerpt(line, pairs.get(f.file) ?? [], f.masked);
    // L'identifiant repose sur la ligne masquée : il survit aux déplacements et ne permet pas de retrouver la valeur.
    const key = [f.rule, f.file, f.commit ?? '', f.rule === 'telephone' || f.rule === 'email' ? '' : shown].join('\0');
    const n = occurrences.get(key) ?? 0;
    occurrences.set(key, n + 1);
    const { check, rule, severity, category, title, commit } = f;
    return { id: createHash('sha256').update(`${key}\0${n}`).digest('hex').slice(0, 10), check, rule, severity, category, title, file: clean(f.file), line: f.line, excerpt: shown, also: [], ...(commit && { commit }), ...advise(f) };
  });
}

interface Group { finding: Finding; ids: string[] }

/** Réunit les endroits où se trouve la même valeur : un seul problème à comprendre, et à corriger partout. */
function group(raw: RawFinding[], findings: Finding[]): Group[] {
  const groups = new Map<string, Finding[]>();
  findings.forEach((f, i) => {
    const r = raw[i]!;
    const key = r.commit || !r.secrets.length ? f.id : [r.check, ...r.secrets.map((s) => (r.check === 'donnees' ? s.replace(/[ .-]/g, '') : s)).sort()].join('\0');
    groups.set(key, [...groups.get(key) ?? [], f]);
  });
  return [...groups.values()].map((list) => {
    const [first, ...others] = list.sort(byImportance) as [Finding, ...Finding[]];
    // Ignorer un endroit vaut pour les autres, sauf si la même valeur réapparaît ailleurs avec une gravité plus forte.
    return { finding: { ...first, also: others.map(({ file, line }) => ({ file, line })) }, ids: list.filter((f) => f.severity === first.severity).map((f) => f.id) };
  });
}

const byImportance = (a: Finding, b: Finding): number =>
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line);

export async function scan(folder: string, options: ScanOptions = {}): Promise<ScanResult> {
  const begin = Date.now();
  const given = resolve(folder);
  if (!existsSync(given) || !statSync(given).isDirectory()) throw new AegisError(`Ce dossier n'existe pas : ${given}`);
  const root = realpathSync(given);
  const config: Config = loadConfig(root);
  const warnings = [...config.warnings];

  options.onProgress?.('fichiers');
  const set = await collectFiles(root, config.exclude);
  warnings.push(...set.warnings);
  // Une analyse qui n'a rien lu ne doit jamais passer pour un succès.
  if (!set.files.length) throw new AegisError(`Aucun fichier à analyser dans ${root}`);
  const tracked = set.isGit ? new Set((await git(root, ['ls-files', '-z', '--cached'])).split('\0')) : null;

  const raw: RawFinding[] = [];
  const problems: Record<CheckId, string[]> = { secrets: [], donnees: [] };
  options.onProgress?.('secrets');
  if (!gitleaksInstalled()) problems.secrets.push('Gitleaks n\'est pas installé');
  else try {
    raw.push(...await scanGitleaks(root, set, options.history ?? false));
  } catch (e) {
    if (!(e instanceof AegisError)) throw e;
    problems.secrets.push(e.message);
  }
  if (options.history && !set.isGit) warnings.push('Ce dossier n\'est pas un dépôt Git : il n\'y a pas d\'historique à analyser.');
  if (existsSync(join(root, '.gitleaksignore'))) warnings.push('Le fichier .gitleaksignore de ce projet peut masquer certains secrets.');

  options.onProgress?.('donnees');
  for (const file of set.files) raw.push(...scanFile(file, config.data, tracked && tracked.has(file.path)));

  const unread = set.tooLarge.length + set.unreadable.length;
  if (unread) for (const list of Object.values(problems)) list.push(`${unread} fichier${unread > 1 ? 's' : ''} non lu${unread > 1 ? 's' : ''}`);
  const off = Object.entries(config.data).filter(([, on]) => !on).map(([k]) => k);
  if (off.length) warnings.push(`Désactivé dans aegis.yaml : ${off.join(', ')}.`);

  const texts = new Map(set.files.filter((f) => raw.some((r) => r.file === f.path)).map((f) => [f.path, f.text.split('\n')]));
  const reasons = new Map(config.ignore.map((i) => [i.id, i.reason]));
  const unique = dedupe(raw), published = publish(unique, texts);
  const findings: Finding[] = [], ignored: Finding[] = [];
  for (const { finding, ids } of group(unique, published).sort((a, b) => byImportance(a.finding, b.finding))) {
    const id = ids.find((i) => reasons.has(i));
    if (id) ignored.push({ ...finding, ignoredBecause: reasons.get(id)! });
    else findings.push(finding);
  }
  const stale = config.ignore.filter((i) => !published.some((f) => f.id === i.id));
  if (stale.length) warnings.push(`aegis.yaml ignore des problèmes qui n'existent plus : ${stale.map((i) => i.id).join(', ')}.`);

  const checks = ([['secrets', 'Secrets'], ['donnees', 'Données sensibles']] as const).map(([id, name]): CheckResult => {
    const count = findings.filter((f) => f.check === id).length;
    const reason = problems[id].join(', ');
    return { id, name, count, state: reason ? 'non-verifie' : count ? 'problemes' : 'rien-trouve', ...(reason && { reason }) };
  });
  return {
    version: 1, project: basename(root), root, date: new Date().toISOString(), durationMs: Date.now() - begin,
    files: { scanned: set.files.length, binary: set.binary, tooLarge: set.tooLarge, unreadable: set.unreadable, excluded: set.excluded },
    checks, findings, ignored, grade: gradeOf(findings), incomplete: checks.some((c) => c.state === 'non-verifie'),
    warnings, notCovered: ['Dépendances', 'Code', 'Docker'],
  };
}
