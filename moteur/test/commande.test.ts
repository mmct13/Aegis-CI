import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { isInstalled, TOOL_NAMES, vulnerabilityListDate } from '../src/tools.ts';
import { VALUES } from './projet-piege.ts';

const temp = mkdtempSync(join(tmpdir(), 'aegis-test-'));
const aegis = (args: string[], env = {}): Promise<{ status: number; stdout: string; stderr: string }> => new Promise((done) =>
  execFile(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], { env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ status: e ? Number(e.code) : 0, stdout, stderr })));
const project = (name: string, files: Record<string, string>): string => {
  mkdirSync(join(temp, name));
  for (const [path, text] of Object.entries(files)) writeFileSync(join(temp, name, path), text);
  return join(temp, name);
};
after(() => rmSync(temp, { recursive: true, force: true }));
assert.ok(TOOL_NAMES.every(isInstalled) && vulnerabilityListDate(), 'Les outils sont nécessaires aux tests : npm run aegis outils installer');

describe('commande', { concurrency: 4 }, () => {
  test('ignorer un problème exige une raison, et survit à un déplacement de ligne', async () => {
    const dir = project('ignore', { 'a.txt': `carte ${VALUES.card}\n` });
    const id = JSON.parse((await aegis(['scan', dir, '--json'])).stdout).findings[0].id;
    writeFileSync(join(dir, 'aegis.yaml'), `ignorer:\n  - id: "${id}"\n`);
    assert.equal((await aegis(['scan', dir])).status, 2);
    writeFileSync(join(dir, 'aegis.yaml'), `ignorer:\n  - id: "${id}"\n    raison: donnée inventée\n`);
    writeFileSync(join(dir, 'a.txt'), `\n\ncarte ${VALUES.card}\n`);
    const again = await aegis(['scan', dir, '--json']);
    assert.equal(again.status, 0);
    assert.equal(JSON.parse(again.stdout).ignored[0].ignoredBecause, 'donnée inventée');
  });

  test('ignorer une valeur banale ne la cache pas si elle apparaît dans un endroit plus grave', async () => {
    const dir = project('aggrave', { 'base.dev.yml': 'DB_PASSWORD: baobab\n' });
    const id = JSON.parse((await aegis(['scan', dir, '--json'])).stdout).findings[0].id;
    writeFileSync(join(dir, 'aegis.yaml'), `ignorer:\n  - id: "${id}"\n    raison: base de développement\n`);
    assert.equal(JSON.parse((await aegis(['scan', dir, '--json'])).stdout).findings.length, 0);
    writeFileSync(join(dir, 'base.yml'), 'DB_PASSWORD: baobab\n');
    const [again] = JSON.parse((await aegis(['scan', dir, '--json'])).stdout).findings;
    assert.deepEqual([again.severity, again.file, again.also], ['important', 'base.yml', [{ file: 'base.dev.yml', line: 1 }]]);
  });

  test('une analyse impossible ou incomplète n\'est jamais un succès', async () => {
    const dir = project('propre', { 'a.txt': 'bonjour\n' });
    assert.equal((await aegis(['scan', dir])).status, 0);
    const without = await aegis(['scan', dir], { AEGIS_HOME: join(temp, 'vide') });
    assert.equal(without.status, 2);
    assert.match(without.stdout, /incomplète.*Gitleaks/);
    assert.equal((await aegis(['scan', project('vide-total', {})])).status, 2);
    assert.equal((await aegis(['scan', join(temp, 'absent')])).status, 2);
    writeFileSync(join(dir, 'aegis.yaml'), 'donnees:\n  carte: false\n');
    assert.equal((await aegis(['scan', dir])).status, 2);
  });

  test('un fichier trop gros est signalé', async () => {
    const dir = project('gros', { 'a.txt': 'bonjour\n' });
    for (let i = 0; i < 21; i++) appendFileSync(join(dir, 'gros.csv'), 'x'.repeat(1024 * 1024));
    const run = await aegis(['scan', dir]);
    assert.equal(run.status, 2);
    assert.match(run.stdout, /Non lu : gros\.csv/);
  });

  test('le seuil décide du code de sortie', async () => {
    const dir = project('seuil', { 'a.txt': '+225 07 08 09 10 11\n' });
    assert.equal((await aegis(['scan', dir])).status, 0);
    assert.equal((await aegis(['scan', dir, '--seuil', 'mineur'])).status, 1);
    assert.equal((await aegis(['scan', dir, '--seuil', 'faux'])).status, 2);
  });
});
