/** Pilote la vraie application, avec les vrais outils. Construire avant : npm run build. Photos dans AEGIS_PHOTOS s'il est défini. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';

const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'aegis-test-'))), root = join(temp, 'boutique'), errors: string[] = [];
let app: ElectronApplication, page: Page;
const photo = async (name: string): Promise<void> => { if (process.env.AEGIS_PHOTOS) await page.screenshot({ path: join(process.env.AEGIS_PHOTOS, `${name}.png`), fullPage: true }); };
const button = (name: string | RegExp) => page.getByRole('button', { name });
async function launch(): Promise<void> {
  app = await _electron.launch({ timeout: 20_000, executablePath: createRequire(import.meta.url)('electron') as string, args: [join(import.meta.dirname, '..')], env: { ...process.env as Record<string, string>, AEGIS_HOME: join(temp, 'maison'), AEGIS_ACTION: `compte/depot@${'a'.repeat(40)}` } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('h1').waitFor();
}

before(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/recherche.php'), '<?php\n$q = $_GET[\'q\'];\nmysqli_query($db, "SELECT * FROM produits WHERE nom = \'$q\'");\n');
  writeFileSync(join(root, 'docker-compose.yml'), 'services:\n  db:\n    image: postgres:17\n    ports: ["5432:5432"]\n');
  writeFileSync(join(root, 'Dockerfile'), 'FROM node:24-alpine\nCOPY . /app\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/compte/boutique.git'], { cwd: root });
  // Les vrais outils, mais un dossier Aegis à part : les réglages de l'ordinateur ne bougent pas.
  const real = process.env.AEGIS_HOME ?? join(homedir(), '.aegis');
  mkdirSync(join(temp, 'maison'));
  for (const name of ['outils', 'trivy']) symlinkSync(join(real, name), join(temp, 'maison', name), 'junction');
  await launch();
});
after(async () => {
  await app?.close();
  // Retire les liens d'abord, pour que l'effacement ne puisse pas suivre les vrais outils.
  for (const name of ['outils', 'trivy']) if (existsSync(join(temp, 'maison', name))) unlinkSync(join(temp, 'maison', name));
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
});

test('ajouter un projet et l\'analyser', async () => {
  await page.getByRole('heading', { name: 'Ajoute ton premier projet' }).waitFor();
  await photo('1-vide');
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, root);
  await button('Ajouter un projet').first().click();
  await button('Choisir un dossier').click();
  await page.getByText('Docker.').waitFor();
  await photo('2-ajout');
  await button('Ajouter et analyser').click();
  await page.getByText('En cours…').waitFor();
  await photo('3-analyse');
  await page.getByRole('heading', { name: 'Analyse terminée' }).waitFor();
  await photo('4-terminee');
  await button('Voir le résultat').click();
  await page.getByText('src/recherche.php, ligne 3').waitFor();
  await photo('5-liste');
});
test('corriger une faille, puis revérifier', async () => {
  await button('Accueil').click();
  await page.getByRole('heading', { name: '1 problème à corriger en premier' }).waitFor();
  await photo('6-accueil');
  await button(/Corriger/).click();
  await photo('7-probleme');
  await button('J’ai corrigé, revérifier').click();
  await page.getByText('Aegis trouve toujours ce problème.').waitFor();
  writeFileSync(join(root, 'src/recherche.php'), '<?php\n$r = $db->prepare("SELECT * FROM produits WHERE nom = ?");\n$r->execute([$_GET[\'q\']]);\n');
  await button('J’ai corrigé, revérifier').click();
  await page.getByText('Corrigé. Aegis ne trouve plus ce problème.').waitFor();
  await photo('8-corrige');
});
test('ignorer demande une raison, et se retrouve dans aegis.yaml', async () => {
  await button('Retour aux problèmes').click();
  await button(/base de données db/).click();
  await button('Ignorer ce problème').click();
  await button('Confirmer').click();
  await page.getByText('Écris une raison').waitFor();
  await page.getByLabel('Pourquoi l’ignorer ?').fill('base de développement');
  await photo('9-ignorer');
  await button('Confirmer').click();
  await page.getByText('Ignoré : base de développement').waitFor();
  assert.match(readFileSync(join(root, 'aegis.yaml'), 'utf8'), /raison: base de développement/);
  await button('Rouvrir').click();
  await button('Ignorer ce problème').waitFor();
});
test('la protection bloque un vrai commit, lancé hors de l\'application', async () => {
  const commit = () => spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'x'], { cwd: root, encoding: 'utf8' });
  await button('Protection').click();
  const guard = page.getByRole('switch', { name: /boutique/ });
  await page.getByText('Commits dangereux bloqués').waitFor();
  await button('Ajouter le contrôle GitHub de boutique').click();
  await page.getByText('Contrôle GitHub prêt').waitFor();
  assert.match(readFileSync(join(root, '.github/workflows/aegis.yml'), 'utf8'), /uses: compte\/depot@a{40}/);
  await photo('14-protection');
  writeFileSync(join(root, 'faille.php'), '<?php\nmysqli_query($db, "SELECT * FROM t WHERE nom = \'" . $_GET[\'q\'] . "\'");\n');
  execFileSync('git', ['add', '-A'], { cwd: root });
  const blocked = commit();
  assert.equal(blocked.status, 1, blocked.stderr);
  assert.match(blocked.stderr, /Commit bloqué : 1 problème/);
  await guard.click();
  await page.getByText('Commits non vérifiés').waitFor();
  assert.ok(!existsSync(join(root, '.git/hooks/pre-commit')));
  await guard.click();
  await page.getByText('Commits dangereux bloqués').waitFor();
  rmSync(join(root, 'faille.php'));
  execFileSync('git', ['add', '-A'], { cwd: root });
  const fine = commit();
  assert.equal(fine.status, 0, fine.stderr);
  assert.match(fine.stderr, /rien de dangereux ajouté/);
});
test('arrêter une analyse ne perd pas l\'ancien résultat', async () => {
  await button('Accueil').click();
  await button('Analyser boutique').click();
  await button('Arrêter l’analyse').click();
  await button('Voir boutique').click();
  await page.getByText('Retirer de la liste').waitFor();
  assert.equal(await page.getByText('Pas encore analysé').count(), 0);
});
test('les réglages et les projets sont gardés après un redémarrage', async () => {
  await button('Réglages').click();
  await photo('10-reglages');
  await button('Clair').click();
  await page.getByLabel('Listes d’adresses e-mail').uncheck();
  await page.locator('.light').waitFor();
  await app.close();
  await launch();
  assert.equal(await page.locator('.light').count(), 1);
  await photo('11-clair');
  await button('Voir boutique').click();
  await photo('12-projet-clair');
  await page.setViewportSize({ width: 480, height: 900 });
  await photo('13-etroit');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'rien ne dépasse sur le côté');
});
test('la fenêtre ne peut ni sortir de l\'application ni aller sur Internet', async () => {
  const before = page.url();
  await page.evaluate(() => { location.href = 'https://example.com'; });
  assert.equal(page.url(), before);
  assert.deepEqual(await page.evaluate(() => [typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process]), ['undefined', 'undefined']);
  assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'ouvert', () => 'bloqué')), 'bloqué');
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('example.com')));
});
test('aucune erreur dans la fenêtre', () => assert.deepEqual(errors, []));
