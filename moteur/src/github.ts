import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { git } from './files.ts';
import { clean } from './mask.ts';
import { summary } from './report.ts';
import { reaches } from './scan.ts';
import { AegisError, type ScanResult, type Severity } from './types.ts';

export const WORKFLOW = '.github/workflows/aegis.yml';
const MARK = '# Contrôle de sécurité Aegis';
export type GithubState = 'pret' | 'ancien' | 'absent' | 'autre' | 'sans-github';

/** `action` a la forme « compte/depot@empreinte » : une version fixée, que personne ne peut remplacer après coup. */
export const workflowText = (action: string): string => `${MARK}. Fichier créé par l'application, qui peut le mettre à jour.
name: Aegis

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  aegis:
    name: Sécurité
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: ${action}
`;
const normal = (text: string): string => text.replaceAll('\r\n', '\n');

export async function githubState(root: string, action: string): Promise<GithubState> {
  const path = join(root, WORKFLOW);
  if (existsSync(path)) {
    const text = normal(await readFile(path, 'utf8'));
    return !text.startsWith(MARK) ? 'autre' : !action || text === workflowText(action) ? 'pret' : 'ancien';
  }
  return /github\.com[:/]/i.test(await git(root, ['remote', '-v']).catch(() => '')) ? 'absent' : 'sans-github';
}
export async function addWorkflow(root: string, action: string): Promise<void> {
  if (!/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(action)) throw new AegisError('Cette version d\'Aegis n\'est pas encore en ligne : GitHub ne pourrait pas l\'utiliser.');
  if (await githubState(root, action) === 'autre') throw new AegisError(`Le fichier ${WORKFLOW} existe déjà et ne vient pas d'Aegis.`);
  const path = join(root, WORKFLOW);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, workflowText(action));
}
export async function removeWorkflow(root: string): Promise<void> {
  const state = await githubState(root, '');
  if (state === 'pret') await rm(join(root, WORKFLOW));
}

const escape = (text: string): string => text.split('\n').map((line) => clean(line).replaceAll('%', '%25').replaceAll('\r', '')).join('%0A');
const property = (text: string): string => escape(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
/** Commentaires affichés par GitHub à côté du code. */
export function annotations(result: ScanResult, threshold: Severity): string {
  const lines = result.findings.map((f) => `::${reaches([f], threshold) ? 'error' : 'warning'} file=${property(f.file)},line=${f.line},title=${property(f.title)}::${escape([f.why, ...f.fix.map((x, i) => `${i + 1}. ${x}`)].join('\n'))}`);
  for (const c of result.checks) if (c.reason) lines.push(`::${c.failed ? 'error' : 'warning'} title=${property(`${c.name} : vérification incomplète`)}::${escape(c.reason)}`);
  return lines.map((l) => l + '\n').join('');
}
/** Résumé affiché sur la page du contrôle. */
export function markdown(result: ScanResult): string {
  const cell = (text: string): string => clean(text).replace(/[\\`*_{}[\]<>|#&]/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll('\n', ' ');
  return [`## Aegis : note ${result.grade}${result.incomplete ? ' (provisoire)' : ''}`, '', summary(result.findings) || 'Aucun problème trouvé dans ce qui a été vérifié.', '',
    ...result.checks.filter((c) => c.reason).map((c) => `- ${c.name}, vérification incomplète : ${cell(c.reason!)}`), '',
    ...(result.findings.length ? ['| Gravité | Problème | Où |', '|---|---|---|', ...result.findings.slice(0, 100).map((f) => `| ${f.severity} | ${cell(f.title)} | ${cell(f.file)}, ligne ${f.line} |`)] : []), ''].join('\n');
}
