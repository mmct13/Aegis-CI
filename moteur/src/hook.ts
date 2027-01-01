import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { git } from './files.ts';
import { AegisError } from './types.ts';

const MARK = '# Protection Aegis';
/** `autre` : le projet gère ses hooks avec son propre outil, comme husky. */
export type GuardState = 'active' | 'inactive' | 'autre' | 'sans-git';
/** Code renvoyé par « aegis garde » pour bloquer. Tout autre échec est une panne d'Aegis, pas un problème dans le commit. */
export const BLOCKED = 3;

async function locate(root: string): Promise<{ state: GuardState; hook: string; content: string }> {
  const none = { hook: '', content: '' };
  const top = await git(root, ['rev-parse', '--show-toplevel']).then((s) => s.trim(), () => '');
  if (!top) return { state: 'sans-git', ...none };
  if ((await git(top, ['config', '--get', 'core.hooksPath']).catch(() => '')).trim()) return { state: 'autre', ...none };
  const hook = join(resolve(top, (await git(top, ['rev-parse', '--git-path', 'hooks'])).trim()), 'pre-commit');
  const content = existsSync(hook) ? await readFile(hook, 'utf8') : '';
  return { state: content.includes(MARK) ? 'active' : 'inactive', hook, content };
}
export const guardState = async (root: string): Promise<GuardState> => (await locate(root)).state;

/** Ligne à ajouter soi-même quand le projet a déjà son gestionnaire de hooks. */
export const guardCommand = (cli: string): string => `node "${cli.replaceAll('\\', '/')}" garde`;

export async function installGuard(root: string, cli: string): Promise<void> {
  const { state, hook, content } = await locate(root);
  if (state === 'sans-git') throw new AegisError('Ce dossier n\'est pas un dépôt Git : il n\'y a pas de commit à vérifier.');
  if (state === 'autre') throw new AegisError(`Ce projet gère déjà ses vérifications avec un autre outil (core.hooksPath). Ajoute-lui cette commande : ${guardCommand(cli)}`);
  const script = `#!/bin/sh
${MARK}. Pour la retirer : page Protection de l'application, ou « aegis proteger --retirer ».
avant="$(dirname "$0")/pre-commit.avant-aegis"
if [ -f "$avant" ]; then "$avant" "$@" || exit $?; fi
cli='${cli.replaceAll('\\', '/').replaceAll('\'', '\'\\\'\'')}'
if [ ! -f "$cli" ] || ! command -v node >/dev/null 2>&1; then
  echo "Aegis : commit NON vérifié, car Aegis ou Node.js est introuvable." >&2
  exit 0
fi
node "$cli" garde
case $? in
  0) exit 0 ;;
  ${BLOCKED}) exit 1 ;;
  *) echo "Aegis : commit NON vérifié, à cause de l'erreur ci-dessus." >&2; exit 0 ;;
esac
`;
  if (content === script) return;
  await mkdir(join(hook, '..'), { recursive: true });
  // Un hook déjà présent est gardé : il passe avant Aegis, et retrouve sa place si la protection est retirée.
  if (content && state !== 'active') await rename(hook, `${hook}.avant-aegis`);
  await writeFile(hook, script);
  await chmod(hook, 0o755);
}

export async function removeGuard(root: string): Promise<void> {
  const { state, hook } = await locate(root);
  if (state !== 'active') return;
  if (existsSync(`${hook}.avant-aegis`)) await rename(`${hook}.avant-aegis`, hook);
  else await rm(hook);
}
