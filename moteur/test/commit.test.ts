import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { addWorkflow, annotations, githubState, markdown, removeWorkflow, WORKFLOW } from '../src/github.ts';
import { addedLines } from '../src/guard.ts';
import { guardState, installGuard, removeGuard } from '../src/hook.ts';
import type { Finding, ScanResult } from '../src/types.ts';
import { VALUES } from './projet-piege.ts';

const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'aegis-test-'))), cli = join(import.meta.dirname, '../src/cli.ts');
after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));

function repository(name: string) {
  const root = join(temp, name);
  mkdirSync(root, { recursive: true });
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  for (const [key, value] of [['user.name', 'Aegis'], ['user.email', 'aegis@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']] as const) git('config', key, value);
  const write = (path: string, text: string): void => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (args: string[] = [], env = {}): Promise<{ ok: boolean; text: string }> => new Promise((done) =>
    execFile('git', ['commit', '-m', 'essai', ...args], { cwd: root, env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ ok: !e, text: stdout + stderr })));
  return { root, git, write, commit };
}
const secret = `<?php $cle = '${VALUES.stripe}';\n`, safe = '<?php echo 1;\n';

describe('commits', { concurrency: 4 }, () => {
  test('un secret ajouté bloque le commit, sans être affiché en clair', async () => {
    const { root, git, write, commit } = repository('secret');
    await installGuard(root, cli);
    write('a.php', safe);
    git('add', '-A');
    const first = await commit();
    assert.ok(first.ok, first.text);
    assert.match(first.text, /1 fichier vérifié, rien de dangereux/);
    write('paiement é "1".php'.replaceAll('"', process.platform === 'win32' ? '' : '"'), secret);
    git('add', '-A');
    const blocked = await commit();
    assert.ok(!blocked.ok);
    assert.match(blocked.text, /Commit bloqué : 1 problème/);
    assert.ok(!blocked.text.includes(VALUES.stripe));
    // La version préparée compte, même si le dossier a déjà été corrigé.
    git('reset', '-q');
    write('b.php', secret);
    git('add', 'b.php');
    write('b.php', safe);
    assert.ok(!(await commit()).ok);
    assert.match((await commit(['-a'])).text, /vérifié/, 'commit -a utilise un index temporaire');
  });

  test('un ancien problème ne bloque pas un autre changement du même fichier', async () => {
    const { root, git, write, commit } = repository('ancien');
    write('a.php', secret + '$x = 1;\n');
    git('add', '-A');
    await commit();
    await installGuard(root, cli);
    write('a.php', `<?php\n// déplacé\n${secret.slice(6)}$x = 2;\n`);
    git('add', '-A');
    assert.ok(!(await commit()).ok, 'la ligne du secret a changé');
    write('a.php', secret + '$x = 2;\n');
    git('add', '-A');
    const other = await commit();
    assert.ok(other.ok, other.text);
    git('mv', 'a.php', 'c.php');
    assert.ok((await commit()).ok, 'renommer ne bloque pas');
  });

  test('une faille créée loin de la ligne modifiée est vue', async () => {
    const { root, git, write, commit } = repository('loin');
    const code = (source: string): string => `<?php\n$q = ${source};\n$a = 1;\nmysqli_query($db, "SELECT * FROM t WHERE nom = '$q'");\n`;
    write('a.php', code('\'fixe\''));
    git('add', '-A');
    await commit();
    await installGuard(root, cli);
    write('a.php', code('$_GET[\'q\']'));
    git('add', '-A');
    const blocked = await commit();
    assert.ok(!blocked.ok, blocked.text);
    assert.match(blocked.text, /a\.php, ligne 4/);
    // Ignoré dans l'application, donc dans le dossier : le commit passe.
    const id = blocked.text.match(/Identifiant : (\w+)/)![1];
    write('aegis.yaml', `ignorer:\n  - id: "${id}"\n    raison: essai\n`);
    const again = await commit();
    assert.ok(again.ok, again.text);
  });

  test('le seuil vient du projet, sinon de l\'application', async () => {
    const { root, git, write, commit } = repository('seuil'), home = join(temp, 'maison');
    await installGuard(root, cli);
    write('docker-compose.yml', 'services:\n  db:\n    image: postgres:17\n    ports: ["5432:5432"]\n');
    git('add', '-A');
    mkdirSync(join(home, 'garde'), { recursive: true });
    writeFileSync(join(home, 'garde', 'reglages.json'), '{"seuil":"important","sans":[]}');
    const strict = await commit([], { AEGIS_HOME: home });
    assert.ok(!strict.ok);
    assert.match(strict.text, /non vérifié : Secrets : Gitleaks n'est pas installé/);
    write('aegis.yaml', 'seuil: urgent\n');
    assert.ok((await commit([], { AEGIS_HOME: home })).ok);
  });

  test('une panne d\'Aegis laisse passer le commit, en le disant', async () => {
    const { root, git, write, commit } = repository('panne');
    await installGuard(root, join(temp, 'l\'absent', 'cli.js'));
    write('a.php', secret);
    git('add', '-A');
    const missing = await commit();
    assert.ok(missing.ok);
    assert.match(missing.text, /NON vérifié/);
    await installGuard(root, cli);
    write('aegis.yaml', 'seuil: faux\n');
    write('b.php', secret);
    git('add', '-A');
    const broken = await commit();
    assert.ok(broken.ok);
    assert.match(broken.text, /seuil.*\n.*NON vérifié/);
  });

  test('le hook déjà présent est gardé, et rendu', async () => {
    const { root, git, write, commit } = repository('hook'), hook = join(root, '.git/hooks/pre-commit'), mine = '#!/bin/sh\necho MON-HOOK\n[ ! -f stop ]\n';
    mkdirSync(join(hook, '..'), { recursive: true });
    writeFileSync(hook, mine, { mode: 0o755 });
    assert.equal(await guardState(root), 'inactive');
    await installGuard(root, cli);
    await installGuard(root, cli);
    assert.equal(await guardState(root), 'active');
    write('a.php', safe);
    git('add', '-A');
    const both = await commit();
    assert.ok(both.ok && both.text.includes('MON-HOOK') && both.text.includes('1 fichier vérifié'), both.text);
    write('stop', '');
    git('add', '-A');
    assert.ok(!(await commit()).ok, 'un refus de l\'ancien hook compte toujours');
    await removeGuard(root);
    assert.equal(readFileSync(hook, 'utf8'), mine);
    git('config', 'core.hooksPath', '.husky');
    assert.equal(await guardState(root), 'autre');
    await assert.rejects(installGuard(root, cli), /autre outil/);
  });
});

test('les lignes ajoutées ne peuvent pas être imitées par un contenu', () => {
  const added = addedLines('--- a/x y.txt\n+++ b/x y.txt\t\n@@ -3,2 +3 @@ f\n-+++ b/faux\n--- a/faux\n+++ b/faux\n@@ -9,0 +10,2 @@\n+a\n+b\n\\ No newline at end of file\n--- a/z\n+++ b/z\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n');
  assert.deepEqual([...added].map(([f, l]) => [f, [...l]]), [['x y.txt', [3, 10, 11]], ['z', [1]]]);
});

test('le contrôle GitHub est créé, mis à jour et retiré sans toucher à un fichier étranger', async () => {
  const { root, git, write } = repository('github'), v1 = `compte/depot@${'a'.repeat(40)}`, v2 = `compte/depot@${'b'.repeat(40)}`;
  assert.equal(await githubState(root, v1), 'sans-github');
  git('remote', 'add', 'origin', 'https://github.com/compte/projet.git');
  assert.equal(await githubState(root, v1), 'absent');
  await assert.rejects(addWorkflow(root, ''), /pas encore en ligne/);
  await addWorkflow(root, v1);
  appendFileSync(join(root, 'rien'), '');
  assert.deepEqual([await githubState(root, v1), await githubState(root, v2)], ['pret', 'ancien']);
  await removeWorkflow(root);
  assert.ok(!existsSync(join(root, WORKFLOW)));
  write(WORKFLOW, 'name: autre\n');
  await assert.rejects(addWorkflow(root, v1), /ne vient pas d'Aegis/);
  await removeWorkflow(root);
  assert.ok(existsSync(join(root, WORKFLOW)));
});

test('un nom de fichier piégé ne peut pas donner d\'ordre à GitHub', () => {
  const finding: Finding = { id: 'a', check: 'code', rule: 'r', severity: 'urgent', category: 'Code', title: 'T', file: 'a\n::error::b,c.js', line: 2, excerpt: '', also: [], why: 'w\n::stop', fix: ['50%'] };
  const result = { grade: 'D', incomplete: false, checks: [], findings: [finding] } as unknown as ScanResult;
  const text = annotations(result, 'urgent');
  assert.equal(text.trim().split('\n').length, 1);
  assert.match(text, /^::error file=.*,line=2,title=T::w%0A::stop%0A1\. 50%25\n$/);
  assert.ok(!markdown({ ...result, findings: [{ ...finding, title: '[x](http://y) <img>' }] }).includes('<img>'));
});
