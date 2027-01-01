#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { loadConfig, parseSeverity } from './config.ts';
import { GITLEAKS_VERSION, gitleaksInstalled, installGitleaks } from './gitleaks.ts';
import { renderText } from './report.ts';
import { reaches, scan } from './scan.ts';
import { AegisError, SEVERITIES } from './types.ts';

const HELP = `aegis : trouve les secrets et les données sensibles oubliés dans un projet

  aegis scan [dossier]       analyse un projet (le dossier courant par défaut)
  aegis outils               montre les outils installés
  aegis outils installer     installe Gitleaks ${GITLEAKS_VERSION} dans ton dossier personnel

Options de scan
  --details                  explique chaque problème et comment le corriger
  --historique               cherche aussi dans les anciens commits
  --seuil <gravité>          échoue dès « urgent », « important » ou « mineur »
  --json                     résultat pour un autre programme

Code de sortie
  0  rien au niveau du seuil
  1  au moins un problème atteint le seuil
  2  analyse impossible ou incomplète
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      details: { type: 'boolean', default: false }, historique: { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
      seuil: { type: 'string' }, aide: { type: 'boolean', short: 'h', default: false }, help: { type: 'boolean', default: false },
    },
  });
  const [command, argument, ...rest] = positionals;
  if (values.aide || values.help || !command || command === 'aide') { process.stdout.write(HELP); return 0; }
  if (rest.length) throw new AegisError(`Argument en trop : ${rest.join(' ')}`);

  if (command === 'outils') {
    if (argument === 'installer') {
      console.log(gitleaksInstalled() ? 'Gitleaks est déjà installé.' : `Téléchargement de Gitleaks ${GITLEAKS_VERSION} (environ 8 Mo)…`);
      console.log(`Prêt : ${await installGitleaks()}`);
    } else if (argument) throw new AegisError(`Action inconnue : ${argument}`);
    else console.log(`Gitleaks ${GITLEAKS_VERSION} : ${gitleaksInstalled() ? 'prêt' : 'absent (lance « aegis outils installer »)'}`);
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
    if (!gitleaksInstalled()) console.log('\nInstalle l\'outil manquant : aegis outils installer');
  }
  return reaches(result.findings, threshold) ? 1 : result.incomplete ? 2 : 0;
}

try {
  process.exitCode = await main();
} catch (e) {
  const known = e instanceof AegisError || String((e as { code?: string }).code).startsWith('ERR_PARSE_ARGS');
  console.error(known ? `Erreur : ${(e as Error).message}` : e);
  process.exitCode = 2;
}
