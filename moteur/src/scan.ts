import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { advise } from './advice.ts';
import { DATA_KINDS, loadConfig, type Config, type DataKind } from './config.ts';
import { collectFiles, git } from './files.ts';
import { scanGitleaks } from './gitleaks.ts';
import { clean, excerpt, maskSecret } from './mask.ts';
import { scanCode, type CheckOutput } from './opengrep.ts';
import { ARCHIVE, scanFile } from './rules.ts';
import { isInstalled, TOOLS, withSignal, type ToolName } from './tools.ts';
import { scanDependencies, scanDocker } from './trivy.ts';
import { AegisError, SEVERITIES, type CheckId, type CheckResult, type Finding, type RawFinding, type ScanResult, type Severity } from './types.ts';

export interface ScanOptions {
  /** Cherche aussi les secrets retirés des fichiers mais encore présents dans l'historique Git. */
  history?: boolean;
  /** Données à ne pas chercher, en plus de celles désactivées dans aegis.yaml. */
  without?: DataKind[];
  /** Seuls fichiers à lire, tous enregistrés dans Git. Sert à vérifier un commit. */
  only?: string[];
  /** Arrête l'analyse et les outils en cours. */
  signal?: AbortSignal;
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
    const line = f.commit || f.rule === 'fichier-env' || f.check === 'dependances' ? undefined : texts.get(f.file)?.[f.line - 1];
    const shown = line === undefined ? f.masked : excerpt(line, pairs.get(f.file) ?? [], f.masked);
    // L'identifiant repose sur la ligne masquée : il survit aux déplacements et ne permet pas de retrouver la valeur.
    const key = [f.rule, f.file, f.commit ?? '', f.key ?? (f.rule === 'telephone' || f.rule === 'email' ? '' : shown)].join('\0');
    const n = occurrences.get(key) ?? 0;
    occurrences.set(key, n + 1);
    const { check, rule, severity, category, title, commit } = f;
    return { id: createHash('sha256').update(`${key}\0${n}`).digest('hex').slice(0, 10), check, rule, severity, category, title, file: clean(f.file), line: f.line, excerpt: shown, also: [], ...(commit && { commit }), ...advise(f) };
  });
}

/** Du code archivé ne tourne en principe plus : ses failles ne doivent pas noyer celles du vrai projet. Ses secrets, eux, gardent leur gravité. */
function calmArchives(raw: RawFinding[], warnings: string[]): RawFinding[] {
  const kept: RawFinding[] = [], libraries = new Map<string, RawFinding[]>();
  let calmed = false;
  for (const f of raw) {
    if (!ARCHIVE.test(f.file) || f.check === 'secrets' || f.check === 'donnees') { kept.push(f); continue; }
    calmed = true;
    if (f.check === 'dependances') libraries.set(f.file, [...libraries.get(f.file) ?? [], f]);
    else kept.push({ ...f, severity: 'mineur' });
  }
  for (const [file, list] of libraries) {
    const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.', names = list.sort(byImportance).map((f) => f.title.split(' a ')[0]!);
    kept.push({
      ...list[0]!, rule: 'dependances-archivees', severity: 'mineur', line: 1, key: list.map((f) => f.key).sort().join('\n'),
      title: `${list.length} bibliothèque${list.length > 1 ? 's' : ''} vulnérable${list.length > 1 ? 's' : ''} dans du code archivé`,
      masked: names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : ''),
      why: 'Sans danger si ce code ne tourne plus nulle part. S\'il est encore en ligne quelque part, ces failles comptent vraiment.',
      fix: ['Si ce code ne sert plus, supprime-le : Git garde l\'ancienne version.', `S'il tourne encore, vois le détail avec : aegis scan ${folder}`],
    });
  }
  if (calmed) warnings.push('Le code rangé dans un dossier « archive » est supposé arrêté : ses problèmes de dépendances, de code et de Docker sont comptés comme mineurs.');
  return kept;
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

const byImportance = (a: Place, b: Place): number =>
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line);
type Place = Pick<Finding, 'severity' | 'file' | 'line'>;

const needs = (tool: ToolName, work: () => Promise<CheckOutput>) => async (): Promise<CheckOutput> => {
  if (!isInstalled(tool)) throw new AegisError(`${TOOLS[tool].label} n'est pas installé`);
  return work();
};

export function scan(folder: string, options: ScanOptions = {}): Promise<ScanResult> {
  return withSignal(options.signal, () => analyse(folder, options));
}

async function analyse(folder: string, options: ScanOptions): Promise<ScanResult> {
  const begin = Date.now();
  const given = resolve(folder);
  if (!existsSync(given) || !statSync(given).isDirectory()) throw new AegisError(`Ce dossier n'existe pas : ${given}`);
  const root = realpathSync(given);
  const config: Config = loadConfig(root);
  const warnings = [...config.warnings];
  const off = DATA_KINDS.filter((k) => !config.data[k] || options.without?.includes(k));
  for (const kind of off) config.data[kind] = false;

  const checkStop = (): void => { if (options.signal?.aborted) throw new AegisError('Analyse arrêtée.'); };
  const step = (name: 'fichiers' | CheckId): void => { checkStop(); options.onProgress?.(name); };
  step('fichiers');
  const set = await collectFiles(root, config.exclude, options.only);
  warnings.push(...set.warnings);
  // Une analyse qui n'a rien lu ne doit jamais passer pour un succès.
  if (!set.files.length && !options.only) throw new AegisError(`Aucun fichier à analyser dans ${root}`);
  const tracked = set.isGit ? new Set((await git(root, ['ls-files', '-z', '--cached'])).split('\0')) : options.only ? new Set(options.only) : null;

  const raw: RawFinding[] = [];
  const problems: Record<CheckId, string[]> = { secrets: [], donnees: [], dependances: [], code: [], docker: [] };
  const absent = new Set<CheckId>(), failed = new Set<CheckId>();
  if (options.history && !set.isGit) warnings.push('Ce dossier n\'est pas un dépôt Git : il n\'y a pas d\'historique à analyser.');
  if (existsSync(join(root, '.gitleaksignore'))) warnings.push('Le fichier .gitleaksignore de ce projet peut masquer certains secrets.');

  /** Une vérification qui échoue est « incomplète » ; elle n'empêche pas les autres. */
  const attempt = async (id: CheckId, work: () => Promise<CheckOutput>): Promise<void> => {
    step(id);
    try {
      const output = await work();
      raw.push(...output.findings);
      problems[id].push(...output.problems);
      warnings.push(...output.notes ?? []);
      if (!output.concerned) absent.add(id);
      if (output.failed) failed.add(id);
    } catch (e) {
      checkStop();
      if (!(e instanceof AegisError)) throw e;
      problems[id].push(e.message);
      failed.add(id);
    }
  };
  await attempt('secrets', needs('gitleaks', async () => ({ findings: await scanGitleaks(root, set, options.history ?? false), problems: [], concerned: true })));
  step('donnees');
  for (const file of set.files) raw.push(...scanFile(file, config.data, tracked && tracked.has(file.path)));
  await attempt('dependances', needs('trivy', () => scanDependencies(set)));
  await attempt('code', needs('opengrep', () => scanCode(set)));
  await attempt('docker', () => scanDocker(set, isInstalled('trivy')));

  const unread = set.tooLarge.length + set.unreadable.length;
  if (unread) for (const id of ['secrets', 'donnees'] as const) problems[id].push(`${unread} fichier${unread > 1 ? 's' : ''} non lu${unread > 1 ? 's' : ''}`);
  if (off.length) warnings.push(`Non cherché, selon tes réglages : ${off.join(', ')}.`);

  const texts = new Map(set.files.filter((f) => raw.some((r) => r.file === f.path)).map((f) => [f.path, f.text.split('\n')]));
  const reasons = new Map(config.ignore.map((i) => [i.id, i.reason]));
  const unique = dedupe(calmArchives(raw, warnings)), published = publish(unique, texts);
  const findings: Finding[] = [], ignored: Finding[] = [];
  for (const { finding, ids } of group(unique, published).sort((a, b) => byImportance(a.finding, b.finding))) {
    const id = ids.find((i) => reasons.has(i));
    if (id) ignored.push({ ...finding, ignoredBecause: reasons.get(id)!, ignoredAs: id });
    else findings.push(finding);
  }
  const stale = config.ignore.filter((i) => !published.some((f) => f.id === i.id));
  if (stale.length) warnings.push(`aegis.yaml ignore des problèmes qui n'existent plus : ${stale.map((i) => i.id).join(', ')}.`);

  const checks = ([['secrets', 'Secrets'], ['donnees', 'Données sensibles'], ['dependances', 'Dépendances'], ['code', 'Code'], ['docker', 'Docker']] as const).map(([id, name]): CheckResult => {
    const count = findings.filter((f) => f.check === id).length;
    const reason = problems[id].join(', ');
    return { id, name, count, state: reason ? 'non-verifie' : count ? 'problemes' : absent.has(id) ? 'non-concerne' : 'rien-trouve', ...(reason && { reason }), ...(failed.has(id) && { failed: true }) };
  });
  return {
    version: 1, project: basename(root), root, date: new Date().toISOString(), durationMs: Date.now() - begin,
    files: { scanned: set.files.length, binary: set.binary, tooLarge: set.tooLarge, unreadable: set.unreadable, excluded: set.excluded },
    checks, findings, ignored, grade: gradeOf(findings), incomplete: checks.some((c) => c.state === 'non-verifie'),
    warnings,
  };
}
