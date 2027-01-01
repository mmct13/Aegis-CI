#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { DATA_KINDS, loadConfig, parseSeverity } from './config.ts';
import { annotations, markdown } from './github.ts';
import { checkCommit, renderCommit, type GuardOptions } from './guard.ts';
import { BLOCKED, installGuard, removeGuard } from './hook.ts';
import { renderText } from './report.ts';
import { reaches, scan } from './scan.ts';
import { guardSettings, installTool, isInstalled, TOOL_NAMES, TOOLS, updateVulnerabilityList, vulnerabilityListDate, type OnDownload } from './tools.ts';
import { AegisError, SEVERITIES } from './types.ts';

const HELP = `aegis : trouve ce qui est dangereux dans un projet, et explique comment le corriger

  aegis scan [dossier]       analyse un projet (le dossier courant par défaut)
  aegis proteger [dossier]   vérifie chaque commit de ce projet et bloque les dangereux (--retirer pour arrêter)
  aegis garde                vérifie le commit en préparation
  aegis outils               montre les outils installés
  aegis outils installer     installe ce qui manque dans ton dossier personnel (265 Mo à télécharger, 2,2 Go sur le disque)
  aegis outils actualiser    met à jour la liste des failles connues

Options de scan
  --details                  explique chaque problème et comment le corriger
  --historique               cherche aussi dans les anciens commits
  --seuil <gravité>          échoue dès « urgent », « important » ou « mineur »
  --json                     résultat pour un autre programme
  --github                   résultat affiché par GitHub Actions
  --tolerer-partiel          n'échoue pas si une partie seulement n'a pas pu être vérifiée

Code de sortie
  0  rien au niveau du seuil
  1  au moins un problème atteint le seuil
  2  analyse impossible ou incomplète
`;

/** Avancement sur une seule ligne dans un terminal, silencieux ailleurs. */
function progress(label: string): OnDownload {
  let last = 0;
  return (received, total) => {
    if (!process.stderr.isTTY || Date.now() - last < 200) return;
    last = Date.now();
    process.stderr.write(`\r${label} : ${(received / 1e6).toFixed(0)}${total ? ` / ${(total / 1e6).toFixed(0)}` : ''} Mo   `);
  };
}
const day = (date: Date): string => date.toLocaleDateString('fr-FR');

async function tools(action: string | undefined): Promise<number> {
  const list = vulnerabilityListDate();
  if (!action) {
    for (const name of TOOL_NAMES) console.log(`${TOOLS[name].label.padEnd(20)}${TOOLS[name].role.padEnd(25)}${isInstalled(name) ? 'prêt' : 'absent'}`);
    console.log(`${'Liste des failles'.padEnd(20)}${'dépendances'.padEnd(25)}${list ? `du ${day(list)}` : 'absente'}`);
    return 0;
  }
  if (action !== 'installer' && action !== 'actualiser') throw new AegisError(`Action inconnue : ${action}`);
  if (action === 'installer') for (const name of TOOL_NAMES) {
    if (isInstalled(name)) { console.log(`${TOOLS[name].label} est déjà installé.`); continue; }
    console.log(`Téléchargement de ${TOOLS[name].label} ${TOOLS[name].version}…`);
    await installTool(name, progress(TOOLS[name].label));
    console.log(`\r${TOOLS[name].label} est prêt.          `);
  }
  if (action === 'actualiser' || !list) {
    console.log('Téléchargement de la liste des failles (environ 160 Mo)…');
    console.log(`\rListe des failles du ${day(await updateVulnerabilityList(progress('Liste des failles')))}.          `);
  }
  return 0;
}

function guardOptions(): GuardOptions {
  const env = { ...process.env };
  // Ces variables désignent le dépôt du commit : l'analyse de la copie ne doit pas les voir.
  for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];
  if (!existsSync(guardSettings())) return { env };
  const saved = JSON.parse(readFileSync(guardSettings(), 'utf8')) as { seuil?: unknown; sans?: unknown[] }, threshold = parseSeverity(saved.seuil);
  return { env, without: DATA_KINDS.filter((k) => saved.sans?.includes(k)), ...(threshold && { threshold }) };
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      details: { type: 'boolean', default: false }, historique: { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
      github: { type: 'boolean', default: false }, 'tolerer-partiel': { type: 'boolean', default: false }, retirer: { type: 'boolean', default: false },
      seuil: { type: 'string' }, aide: { type: 'boolean', short: 'h', default: false }, help: { type: 'boolean', default: false },
    },
  });
  const [command, argument, ...rest] = positionals;
  if (values.aide || values.help || !command || command === 'aide') { process.stdout.write(HELP); return 0; }
  if (rest.length) throw new AegisError(`Argument en trop : ${rest.join(' ')}`);

  if (command === 'outils') return tools(argument);
  if (command === 'garde') {
    const check = await checkCommit('.', guardOptions());
    process.stderr.write(renderCommit(check));
    return check.blocking.length ? BLOCKED : 0;
  }
  if (command === 'proteger') {
    await (values.retirer ? removeGuard(argument ?? '.') : installGuard(argument ?? '.', import.meta.filename));
    console.log(values.retirer ? 'Les commits de ce projet ne sont plus vérifiés.' : 'Aegis vérifiera chaque commit de ce projet.');
    return 0;
  }
  if (command !== 'scan') throw new AegisError(`Commande inconnue : ${command}. Lance « aegis aide ».`);

  const folder = argument ?? '.';
  const asked = parseSeverity(values.seuil);
  if (values.seuil !== undefined && !asked) throw new AegisError(`--seuil doit valoir ${SEVERITIES.join(', ')}.`);
  const result = await scan(folder, { history: values.historique });
  const threshold = asked ?? loadConfig(result.root).threshold;
  if (values.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  else {
    process.stdout.write(renderText(result, values.details, process.stdout.isTTY && !process.env.NO_COLOR));
    if (!TOOL_NAMES.every(isInstalled) || !vulnerabilityListDate()) console.log('\nInstalle ce qui manque : aegis outils installer');
  }
  if (values.github) {
    process.stdout.write(annotations(result, threshold));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(result));
  }
  const failed = values['tolerer-partiel'] ? result.checks.some((c) => c.failed) : result.incomplete;
  return reaches(result.findings, threshold) ? 1 : failed ? 2 : 0;
}

try {
  process.exitCode = await main();
} catch (e) {
  const known = e instanceof AegisError || String((e as { code?: string }).code).startsWith('ERR_PARSE_ARGS');
  console.error(known ? `Erreur : ${(e as Error).message}` : e);
  process.exitCode = 2;
}
