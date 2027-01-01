import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gradeOf } from '../../moteur/src/scan.ts';
import { DATA_KINDS, SEVERITIES, type Finding, type ScanResult } from '../../moteur/src/index.ts';
import type { Project, Settings } from './shared.ts';

export interface Saved { projects: Project[]; settings: Settings }
const empty = (): Saved => ({ projects: [], settings: { theme: 'sombre', without: [], level: 'urgent' } });

/** Lit les données de l'application. Un fichier abîmé est mis de côté, jamais écrasé. */
export function load(path: string): { saved: Saved; notice?: string } {
  if (!existsSync(path)) return { saved: empty() };
  try {
    const { projects, settings } = JSON.parse(readFileSync(path, 'utf8')) as Saved;
    if (!Array.isArray(projects) || projects.some((p) => typeof p.id !== 'string' || typeof p.root !== 'string')) throw new Error();
    return { saved: {
      projects: projects.map((p) => ({ ...p, tech: p.tech ?? [], fixed: p.fixed ?? [], past: p.past ?? [] })),
      settings: { theme: settings?.theme === 'clair' ? 'clair' : 'sombre', without: DATA_KINDS.filter((k) => settings?.without?.includes(k)), level: SEVERITIES.find((s) => s === settings?.level) ?? 'urgent' },
    } };
  } catch {
    const aside = `${path}.abime-${Date.now()}`;
    renameSync(path, aside);
    return { saved: empty(), notice: `La liste de tes projets était illisible. Elle est gardée ici : ${aside}` };
  }
}

export function save(path: string, saved: Saved): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', JSON.stringify(saved));
  renameSync(path + '.tmp', path);
}

const LIBRARIES: [string, string][] = [['next', 'Next.js'], ['react-native', 'React Native'], ['react', 'React'], ['vue', 'Vue'], ['@angular/core', 'Angular'], ['svelte', 'Svelte'], ['electron', 'Electron'], ['express', 'Express']];

/** Technologies visibles à la racine du dossier, ou juste en dessous. */
export function detectTech(root: string): string[] {
  const found = new Set<string>();
  const read = (path: string): string => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
  const look = (folder: string, deeper: boolean): void => {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (names.has('package.json')) {
      const text = read(join(folder, 'package.json')), libraries = LIBRARIES.filter(([name]) => text.includes(`"${name}":`)).map(([, label]) => label);
      for (const label of libraries.length ? libraries : ['Node.js']) if (label !== 'React' || !found.has('Next.js')) found.add(label);
    }
    if (names.has('composer.json')) found.add(read(join(folder, 'composer.json')).includes('"laravel/framework"') ? 'Laravel' : 'PHP');
    if (names.has('pubspec.yaml')) found.add('Flutter');
    if (['requirements.txt', 'pyproject.toml', 'Pipfile'].some((n) => names.has(n))) found.add('Python');
    if (names.has('go.mod')) found.add('Go');
    if (names.has('pom.xml') || names.has('build.gradle')) found.add('Java');
    if ([...names].some((n) => n.endsWith('.csproj') || n.endsWith('.sln'))) found.add('.NET');
    if ([...names].some((n) => /^(?:Dockerfile|(?:docker-)?compose(?:\.\w+)?\.ya?ml)$/i.test(n))) found.add('Docker');
    if (deeper) for (const e of entries) if (e.isDirectory() && !/^(?:\.|node_modules$|vendor$|_?archives?$)/i.test(e.name)) look(join(folder, e.name), false);
  };
  look(root, true);
  return [...found].slice(0, 5);
}

/** Recalcule la note et les vérifications après un changement fait dans l'application. */
function recount(result: ScanResult): ScanResult {
  const findings = result.findings.toSorted((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return { ...result, findings, grade: gradeOf(findings), checks: result.checks.map((c) => {
    const count = findings.filter((f) => f.check === c.id).length;
    return { ...c, count, state: c.state === 'non-verifie' ? c.state : count ? 'problemes' : c.state === 'non-concerne' ? c.state : 'rien-trouve' };
  }) };
}
export function markIgnored(result: ScanResult, id: string, reason: string): ScanResult {
  const finding = result.findings.find((f) => f.id === id)!;
  return recount({ ...result, findings: result.findings.filter((f) => f !== finding), ignored: [...result.ignored, { ...finding, ignoredBecause: reason, ignoredAs: id }] });
}
export function markOpen(result: ScanResult, id: string): ScanResult {
  const { ignoredBecause: _reason, ignoredAs: _as, ...finding } = result.ignored.find((f) => f.id === id)!;
  return recount({ ...result, findings: [...result.findings, finding], ignored: result.ignored.filter((f) => f.id !== id) });
}

/** Enregistre une analyse, et note ce qui a été corrigé depuis la précédente. */
export function withResult(project: Project, result: ScanResult, scope: string): Project {
  const { error: _error, ...rest } = project, before = project.result;
  const present = new Set([...result.findings, ...result.ignored].map((f) => f.id));
  const reason = (r: ScanResult, f: Finding): string | undefined => r.checks.find((c) => c.id === f.check)?.reason;
  // Un problème absent n'est « corrigé » que si la nouvelle analyse a cherché au moins aussi bien que l'ancienne.
  const comparable = before && project.scope === scope && result.files.excluded <= before.files.excluded;
  const fixed = comparable ? before.findings.filter((f) => !present.has(f.id) && [undefined, reason(before, f)].includes(reason(result, f))) : [];
  const count = (s: Finding['severity']): number => result.findings.filter((f) => f.severity === s).length;
  return {
    ...rest, result, scope,
    fixed: [...fixed.map((f) => ({ ...f, fixedAt: result.date })), ...project.fixed.filter((f) => !present.has(f.id) && !fixed.some((n) => n.id === f.id))].slice(0, 200),
    past: [...project.past, { date: result.date, incomplete: result.incomplete, urgent: count('urgent'), important: count('important'), mineur: count('mineur') }].slice(-100),
  };
}
