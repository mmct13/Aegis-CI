import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { loadConfig, setIgnored } from '../src/config.ts';
import { scan } from '../src/scan.ts';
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

test('ignorer depuis l\'application garde le reste de aegis.yaml', () => {
  const dir = project('reglages', { 'aegis.yaml': '# mes réglages\nseuil: mineur # exigeant\nexclure:\n  - docs/**\n' });
  setIgnored(dir, '1234567890', 'donnée : inventée');
  setIgnored(dir, '12345e6789', 'autre');
  assert.deepEqual(loadConfig(dir).ignore, [{ id: '1234567890', reason: 'donnée : inventée' }, { id: '12345e6789', reason: 'autre' }]);
  setIgnored(dir, '12345e6789');
  setIgnored(dir, '1234567890');
  assert.equal(readFileSync(join(dir, 'aegis.yaml'), 'utf8'), '# mes réglages\nseuil: mineur # exigeant\nexclure:\n  - docs/**\n');
  const empty = project('sans-reglages', {});
  setIgnored(empty, 'abcdef0123', 'test');
  assert.equal(loadConfig(empty).ignore.length, 1);
  setIgnored(empty, 'abcdef0123');
  assert.equal(loadConfig(empty).ignore.length, 0);
});
test('une analyse arrêtée ne donne aucun résultat et ne laisse rien derrière elle', async () => {
  const dir = project('arret', { 'a.js': 'eval(x)\n' }), stop = new AbortController();
  await assert.rejects(scan(dir, { signal: stop.signal, onProgress: (step) => { if (step === 'code') setTimeout(() => stop.abort(), 50); } }), /Analyse arrêtée/);
});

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
