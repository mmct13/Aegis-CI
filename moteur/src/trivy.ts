import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';
import { scanCompose } from './compose.ts';
import type { FileSet, SourceFile } from './files.ts';
import type { CheckOutput } from './opengrep.ts';
import { ARCHIVE, DEV_FILE } from './rules.ts';
import { withCopy } from './temp.ts';
import { toolPath, trivyCache, vulnerabilityListDate } from './tools.ts';
import { AegisError, type RawFinding, type Severity } from './types.ts';

const run = promisify(execFile);
const LOCKS = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'composer.lock', 'poetry.lock', 'Pipfile.lock', 'uv.lock', 'requirements.txt', 'pubspec.lock', 'Gemfile.lock', 'go.mod', 'go.sum', 'Cargo.lock', 'packages.lock.json', 'gradle.lockfile'];
/** Fichier qui annonce des dépendances, et fichiers qui en donnent les versions exactes. */
const MANIFESTS: [RegExp, string[], (text: string) => boolean][] = [
  [/^package\.json$/, ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock'], (t) => /"(?:dependencies|optionalDependencies)"\s*:\s*\{\s*"/.test(t)],
  [/^composer\.json$/, ['composer.lock'], (t) => /"require"\s*:\s*\{[^}]*"[\w.-]+\/[\w.-]+"/.test(t)],
  [/^pubspec\.yaml$/, ['pubspec.lock'], (t) => /^dependencies:/m.test(t)],
  [/^Pipfile$/, ['Pipfile.lock'], () => true],
  [/^pyproject\.toml$/, ['poetry.lock', 'uv.lock', 'requirements.txt'], (t) => /^dependencies\s*=\s*\[\s*["']|^\[tool\.poetry\.dependencies\]/m.test(t)],
  [/^Gemfile$/, ['Gemfile.lock'], () => true],
  [/^Cargo\.toml$/, ['Cargo.lock'], (t) => /^\[dependencies\]/m.test(t)],
  [/\.csproj$/, ['packages.lock.json'], (t) => t.includes('<PackageReference')],
  [/^(?:pom\.xml|build\.gradle(?:\.kts)?)$/, ['gradle.lockfile'], () => true],
];
const MAX_LIST_AGE_DAYS = 30;

const base = (path: string): string => posix.basename(path);
const SEVERITY: Record<string, Severity> = { CRITICAL: 'urgent', HIGH: 'important' };

async function trivy(files: SourceFile[], args: string[]): Promise<any[]> {
  // Lancé hors du projet : un trivy.yaml ou un .trivyignore fourni par celui-ci reste sans effet.
  return withCopy(files, async (folder, temp) => {
    await mkdir(trivyCache(), { recursive: true });
    try {
      const { stdout } = await run(toolPath('trivy'), ['fs', ...args, '--format', 'json', '--cache-dir', trivyCache(), '--skip-db-update', '--skip-java-db-update', '--skip-check-update', '--offline-scan', '--disable-telemetry', '--skip-version-check', '--quiet', folder],
        { cwd: temp, maxBuffer: 512 * 1024 * 1024, windowsHide: true, timeout: 10 * 60_000 });
      return JSON.parse(stdout).Results ?? [];
    } catch (e) {
      throw new AegisError(`Trivy n'a pas terminé son analyse (${String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0]!.slice(0, 200)})`);
    }
  });
}

const numbers = (version: string): number[] => (version.match(/\d+/g) ?? []).map(Number);
export function compareVersions(a: string, b: string): number {
  const x = numbers(a), y = numbers(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** Plus petite version qui corrige toutes les failles, en restant si possible dans la même version majeure. */
export function safeVersion(installed: string, fixes: string[]): string | undefined {
  let best: string | undefined;
  for (const fix of fixes) {
    const options = fix.split(',').map((v) => v.trim()).filter((v) => v && compareVersions(v, installed) > 0).sort(compareVersions);
    const choice = options.find((v) => numbers(v)[0] === numbers(installed)[0]) ?? options[0];
    if (choice && (!best || compareVersions(choice, best) > 0)) best = choice;
  }
  return best;
}

const UPDATE: Record<string, (name: string) => string> = {
  npm: (n) => `npm install ${n}`, pnpm: (n) => `pnpm update ${n}`, yarn: (n) => `yarn upgrade ${n}`, composer: (n) => `composer update ${n} --with-dependencies`, pub: (n) => `flutter pub upgrade ${n}`,
};

export async function scanDependencies(set: FileSet): Promise<CheckOutput> {
  const byPath = new Map(set.files.map((f) => [f.path, f]));
  const locks = set.files.filter((f) => LOCKS.includes(base(f.path)));
  const problems: string[] = [], notes: string[] = [];
  const withoutLock = set.files.filter((f) => {
    const rule = MANIFESTS.find(([name]) => name.test(base(f.path)));
    if (!rule?.[2](f.text)) return false;
    // Le fichier de versions peut se trouver plus haut, dans un projet à plusieurs modules.
    for (let dir = posix.dirname(f.path); ; dir = posix.dirname(dir)) {
      const own = posix.dirname(f.path), found = rule[1].map((lock) => byPath.get(posix.join(dir, lock))).find(Boolean);
      // yarn.lock ne cite pas les modules : c'est le package.json voisin qui les annonce.
      if (found && (dir === own || found.text.includes(posix.relative(dir, own)) || byPath.get(posix.join(dir, 'package.json'))?.text.includes('"workspaces"'))) return false;
      if (dir === '.') return true;
    }
  });
  // Du code archivé sans versions connues mérite une remarque, pas une analyse « incomplète ».
  const unlocked = withoutLock.filter((f) => !ARCHIVE.test(f.path)), archived = withoutLock.filter((f) => ARCHIVE.test(f.path));
  if (archived.length) notes.push(`Dépendances non vérifiées dans du code archivé, faute de versions exactes : ${archived.map((f) => f.path).join(', ')}.`);
  if (unlocked.length) problems.push(`versions exactes inconnues pour ${unlocked.slice(0, 3).map((f) => f.path).join(', ')}${unlocked.length > 3 ? '…' : ''}`);
  for (const f of locks.filter((l) => base(l.path) === 'requirements.txt')) {
    const loose = f.text.split('\n').map((l) => l.trim()).filter((l) => /^[A-Za-z0-9]/.test(l) && !/={2,3}\s*\d/.test(l));
    if (loose.length) problems.push(`${f.path} : ${loose.length} bibliothèque${loose.length > 1 ? 's' : ''} sans version exacte`);
  }
  const concerned = locks.length > 0 || withoutLock.length > 0;
  if (!locks.length) return { findings: [], problems, concerned, notes };

  const date = vulnerabilityListDate();
  if (!date) return { findings: [], problems: [...problems, 'la liste des failles n\'est pas installée'], concerned, notes };
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days > MAX_LIST_AGE_DAYS) problems.push(`la liste des failles a ${days} jours`);
  else if (days > 7) notes.push(`La liste des failles a ${days} jours. Pour la mettre à jour : aegis outils actualiser.`);

  const manifests = set.files.filter((f) => MANIFESTS.some(([name]) => name.test(base(f.path))));
  const results = await trivy([...new Set([...locks, ...manifests])], ['--scanners', 'vuln']);
  const findings: RawFinding[] = [];
  for (const result of results) {
    const file = String(result.Target).replaceAll('\\', '/');
    const packages = new Map<string, any>((result.Packages ?? []).map((p: any) => [`${p.Name}@${p.Version}`, p]));
    const groups = new Map<string, any[]>();
    for (const v of result.Vulnerabilities ?? []) {
      const key = `${v.PkgName}@${v.InstalledVersion}`;
      groups.set(key, [...groups.get(key) ?? [], v]);
    }
    for (const [key, list] of groups) {
      const { PkgName: name, InstalledVersion: version } = list[0];
      const ids = [...new Set(list.map((v) => String(v.VulnerabilityID)))].sort();
      const severity = list.some((v) => v.Severity === 'CRITICAL') ? 'urgent' : list.some((v) => v.Severity === 'HIGH') ? 'important' : 'mineur';
      const unfixed = list.filter((v) => !v.FixedVersion).length, safe = safeVersion(version, list.map((v) => v.FixedVersion ?? ''));
      const info = packages.get(key), indirect = info?.Relationship === 'indirect', command = UPDATE[result.Type]?.(name);
      const fix = safe ? [`Passe à la version ${safe} ou plus récente.`] : ['Aucune version corrigée n\'existe encore. Cherche si tu peux te passer de cette bibliothèque.'];
      if (safe && indirect) fix.push(`Elle n'est pas dans tes choix directs : une autre bibliothèque l'apporte. ${result.Type === 'npm' ? 'Lance npm audit fix, ou mets' : 'Mets'} à jour la bibliothèque qui l'utilise.`);
      else if (safe && command) fix.push(`Lance : ${command}${result.Type === 'npm' ? '@' + safe : ''}`);
      if (safe && unfixed) fix.push(`${unfixed} faille${unfixed > 1 ? 's' : ''} n'${unfixed > 1 ? 'ont' : 'a'} pas encore de correction.`);
      if (safe && numbers(safe)[0] !== numbers(version)[0]) fix.push('C\'est un changement de version majeure : lis ses notes avant, car ton code peut devoir changer.');
      fix.push('Teste l\'application après la mise à jour.');
      findings.push({
        check: 'dependances', category: 'Dépendance', rule: 'dependance', severity, title: `${name} ${version} a ${ids.length > 1 ? `${ids.length} failles connues` : 'une faille connue'}`,
        file, line: info?.Locations?.[0]?.StartLine ?? 1, secrets: [], masked: ids.slice(0, 4).join(', ') + (ids.length > 4 ? `, et ${ids.length - 4} autre${ids.length > 5 ? 's' : ''}` : ''),
        // Une nouvelle faille change la clé : ignorer les anciennes ne la cache pas.
        key: `${name}@${version} ${ids.join(' ')}`,
        why: `Ces failles sont publiques, donc faciles à exploiter. La plus grave, selon Trivy : ${String([...list].sort((a, b) => rank(a) - rank(b))[0].Title ?? ids[0]).slice(0, 200)}`, fix,
      });
    }
  }
  return { findings, problems, concerned, notes };
}
const rank = (v: any): number => ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].indexOf(v.Severity) >>> 0;

const ROOT_WHY = 'Si quelqu\'un entre dans l\'application, il obtient tous les droits dans le conteneur.';
/** Contrôles de Trivy traduits. Les conseils de pur style (HEALTHCHECK, ADD au lieu de COPY…) ne sont pas repris. */
const DOCKER: Record<string, { severity: Severity; title: string; why: string; fix: string[] }> = {
  'DS-0001': { severity: 'mineur', title: 'L\'image de base change sans prévenir', why: 'Avec « latest », deux constructions peuvent donner deux résultats différents, dont un cassé ou vulnérable.', fix: ['Écris une version précise, par exemple node:24-alpine.'] },
  'DS-0002': { severity: 'mineur', title: 'Le conteneur tourne avec tous les droits', why: ROOT_WHY, fix: ['Ajoute une instruction USER avec un compte limité, avant CMD. Par exemple : USER node.', 'Vérifie que l\'application démarre et peut écrire là où elle en a besoin.'] },
  'DS-0004': { severity: 'important', title: 'Le port d\'administration à distance (22) est ouvert', why: 'Un conteneur n\'a pas besoin de SSH, et ce port est attaqué en permanence.', fix: ['Retire EXPOSE 22.', 'Pour entrer dans un conteneur, utilise docker exec.'] },
  'DS-0010': { severity: 'mineur', title: 'sudo est utilisé dans l\'image', why: 'sudo permet de reprendre tous les droits dans le conteneur.', fix: ['Lance les commandes d\'installation avant l\'instruction USER, sans sudo.'] },
  'DS-0017': { severity: 'mineur', title: 'Des paquets peu récents risquent d\'être installés', why: 'Docker garde en mémoire le résultat de « update ». Les installations suivantes utilisent alors une vieille liste.', fix: ['Réunis les deux commandes : RUN apt-get update && apt-get install -y …'] },
  'DS-0031': { severity: 'important', title: 'Un secret semble être enregistré dans l\'image', why: 'Toute personne qui a l\'image peut lire ce qui passe par ENV, ARG ou un fichier copié, même effacé ensuite.', fix: ['Donne la valeur au démarrage du conteneur, avec env_file ou environment.', 'Pendant la construction, utilise RUN --mount=type=secret.', 'Si l\'image a été partagée, change le secret.'] },
};

const DOCKERFILE = /(?:^|\/)(?:Dockerfile|Containerfile)(?:\.[\w-]+)*$|\.dockerfile$/i;
const COMPOSE = /(?:^|\/)(?:docker-)?compose(?:\.[\w-]+)*\.ya?ml$/i;

export async function scanDocker(set: FileSet, hasTrivy: boolean): Promise<CheckOutput> {
  const dockerfiles = set.files.filter((f) => DOCKERFILE.test(f.path) && !/\.(?:dockerignore|md)$/.test(f.path)), composes = set.files.filter((f) => COMPOSE.test(f.path));
  const output: CheckOutput = { findings: [], problems: [], concerned: dockerfiles.length + composes.length > 0 };
  for (const file of composes) {
    const { findings, problem } = scanCompose(file);
    output.findings.push(...findings);
    if (problem) output.problems.push(problem);
  }
  if (!dockerfiles.length) return output;
  if (!hasTrivy) { output.problems.push('Trivy n\'est pas installé'); return output; }
  const results = await trivy(dockerfiles, ['--scanners', 'misconfig', '--misconfig-scanners', 'dockerfile']);
  const seen = new Set(results.map((r) => String(r.Target).replaceAll('\\', '/')));
  const missing = dockerfiles.filter((f) => !seen.has(f.path));
  if (missing.length) output.problems.push(`fichier Docker non analysé : ${missing.map((f) => f.path).join(', ')}`);
  for (const result of results) {
    const file = String(result.Target).replaceAll('\\', '/');
    for (const m of result.Misconfigurations ?? []) {
      const known = DOCKER[m.ID], severity = known?.severity ?? SEVERITY[m.Severity];
      // Hors de notre liste, seuls les contrôles que Trivy juge graves sont montrés, avec son texte d'origine.
      if (m.Status !== 'FAIL' || !severity) continue;
      // Quand une instruction manque, on montre la dernière image de base, là où l'ajouter.
      const text = dockerfiles.find((f) => f.path === file)?.text.split('\n') ?? [];
      const line = m.CauseMetadata?.StartLine || Math.max(1, text.findLastIndex((l) => /^\s*FROM\s/i.test(l)) + 1);
      output.findings.push({ check: 'docker', category: 'Docker', rule: String(m.ID).toLowerCase(), severity: DEV_FILE.test(file) ? 'mineur' : severity, title: known?.title ?? `Réglage Docker à revoir : ${m.Title}`, file, line, secrets: [], masked: '', why: known?.why ?? String(m.Description ?? ''), fix: known?.fix ?? [String(m.Resolution ?? '')] });
    }
  }
  return output;
}
