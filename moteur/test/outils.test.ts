import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { scanCompose } from '../src/compose.ts';
import type { FileSet } from '../src/files.ts';
import { scanCode } from '../src/opengrep.ts';
import { download } from '../src/tools.ts';
import { safeVersion, scanDependencies, scanDocker } from '../src/trivy.ts';

const temp = mkdtempSync(join(tmpdir(), 'aegis-test-'));
const set = (files: Record<string, string>): FileSet => ({ files: Object.entries(files).map(([path, text]) => ({ path, text })), skipped: [], isGit: false, binary: 0, tooLarge: [], unreadable: [], excluded: 0, warnings: [] });

const content = randomBytes(300_000), hash = createHash('sha256').update(content).digest('hex');
const ranges: (string | undefined)[] = [];
/** Coupe la connexion tous les 100 000 octets. */
const server = createServer((request, response) => {
  if (request.url === '/absent') return void response.writeHead(404).end();
  ranges.push(request.headers.range);
  const start = Number(request.headers.range?.match(/\d+/)?.[0] ?? 0);
  if (start >= content.length) return void response.writeHead(416).end();
  response.writeHead(start ? 206 : 200, { 'content-length': content.length - start });
  response.write(content.subarray(start, start + 100_000), () => setTimeout(() => start + 100_000 >= content.length ? response.end() : response.destroy(), 20));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const previous = process.env.AEGIS_HOME;
after(() => { server.close(); rmSync(temp, { recursive: true, force: true }); });

test('un téléchargement coupé reprend, et un fichier modifié est refusé', async () => {
  process.env.AEGIS_HOME = temp;
  try {
    assert.deepEqual(readFileSync(await download(url, hash, 'coupe', undefined, {}, 1)), content);
    assert.ok(ranges.length >= 3 && ranges.slice(1).every((r) => r && r !== 'bytes=0-'), ranges.join());
    await assert.rejects(download(url, '0'.repeat(64), 'faux', undefined, {}, 1), /empreinte/);
    await assert.rejects(download(`${url}/absent`, hash, 'absent', undefined, {}, 1), /404/);
    // Un reste abîmé d'un lancement précédent est jeté, puis tout est repris.
    mkdirSync(join(temp, 'telechargements'), { recursive: true });
    writeFileSync(join(temp, 'telechargements', 'abime.partiel'), randomBytes(50_000));
    assert.deepEqual(readFileSync(await download(url, hash, 'abime', undefined, {}, 1)), content);
  } finally {
    if (previous === undefined) delete process.env.AEGIS_HOME; else process.env.AEGIS_HOME = previous;
  }
});

test('la version conseillée corrige tout, sans changer de version majeure si possible', () => {
  assert.equal(safeVersion('4.17.20', ['4.17.21', '4.18.0']), '4.18.0');
  assert.equal(safeVersion('1.2.0', ['0.9.1, 1.2.9, 2.0.1']), '1.2.9');
  assert.equal(safeVersion('1.2.0', ['2.0.1']), '2.0.1');
  assert.equal(safeVersion('1.2.0', ['']), undefined);
});

test('des versions inconnues ne passent jamais pour un succès', async () => {
  const check = async (files: Record<string, string>): Promise<[number, boolean]> => { const r = await scanDependencies(set(files)); return [r.problems.length, r.concerned]; };
  assert.deepEqual(await check({ 'package.json': '{"dependencies":{"a":"1"}}' }), [1, true]);
  // Un fichier de versions plus haut ne compte que s'il parle vraiment de ce module.
  const lock = (path: string): string => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, [path]: {} } });
  assert.deepEqual(await check({ 'outil/package.json': '{"dependencies":{"a":"1"}}', 'package-lock.json': lock('autre') }), [1, true]);
  assert.deepEqual(await check({ 'outil/package.json': '{"dependencies":{"a":"1"}}', 'package-lock.json': lock('outil') }), [0, true]);
  assert.deepEqual(await check({ 'archive/package.json': '{"dependencies":{"a":"1"}}' }), [0, true]);
  assert.deepEqual(await check({ 'requirements.txt': 'flask\nrequests>=2\n' }), [1, true]);
  assert.deepEqual(await check({ 'requirements.txt': 'flask==3.1.0  # web\n' }), [0, true]);
  assert.deepEqual(await check({ 'package.json': '{"name":"vide"}' }), [0, false]);
});

test('compose : seuls les réglages dangereux sont signalés', () => {
  const { findings } = scanCompose({ path: 'compose.yml', text: `services:
  outil:
    image: outil:1
    privileged: true
    network_mode: host
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
  db:
    image: postgres:17
    ports:
      - "5432:5432"
  db2:
    image: registre.ci/mysql:8
    ports: ["127.0.0.1:3306:3306", { target: 3306, published: 3307, host_ip: 127.0.0.1 }]
  web:
    image: mon-site:1
    ports: ["80:80"]
` });
  assert.deepEqual(findings.map((f) => [f.rule, f.line]), [['compose-privileged', 4], ['compose-reseau', 5], ['compose-docker-sock', 7], ['compose-port-base', 11]]);
  assert.ok(scanCompose({ path: 'compose.yml', text: 'services: [\n' }).problem);
});

test('Dockerfile : réglages traduits, aucun texte anglais', async () => {
  const { findings, problems } = await scanDocker(set({ 'Dockerfile': 'FROM node:latest\nENV API_TOKEN=abc\nRUN apt-get update\nEXPOSE 22\nCMD ["node"]\n' }), true);
  assert.deepEqual(problems, []);
  assert.deepEqual(findings.map((f) => [f.rule, f.line]).sort(), [['ds-0001', 1], ['ds-0002', 1], ['ds-0004', 4], ['ds-0017', 3], ['ds-0031', 2]]);
  assert.ok(findings.every((f) => !f.title.startsWith('Réglage Docker à revoir')));
});

test('un fichier de code illisible est annoncé', async () => {
  const { problems, notes } = await scanCode(set({ 'casse.js': 'function ( { ] ]] =>> let let eval(x)\n', 'casse.py': 'def f(:\n  x = = eval(y)\n', 'casse.php': '<?php function ( { ]] $a = ; eval($x);\n', 'bon.js': 'eval(x);\n' }));
  for (const file of ['casse.js', 'casse.py', 'casse.php']) assert.ok([...problems, ...notes ?? []].join().includes(file), file);
});
