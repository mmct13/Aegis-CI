import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { scan } from '../src/scan.ts';
import { isInstalled, TOOL_NAMES, vulnerabilityListDate } from '../src/tools.ts';
import type { ScanResult } from '../src/types.ts';
import { createTrappedProject, TRAPS, VALUES } from './projet-piege.ts';

const temp = mkdtempSync(join(tmpdir(), 'aegis-test-'));
const root = join(temp, 'piege');
const aegis = (args: string[]): { status: number | null; stdout: string; stderr: string } =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], { encoding: 'utf8' });
let result: ScanResult, output: string;

before(() => {
  assert.ok(TOOL_NAMES.every(isInstalled) && vulnerabilityListDate(), 'Les outils sont nécessaires aux tests : npm run aegis outils installer');
  createTrappedProject(root);
  const json = aegis(['scan', root, '--historique', '--json']);
  assert.equal(json.status, 1, json.stderr);
  result = JSON.parse(json.stdout);
  output = json.stdout + aegis(['scan', root, '--historique', '--details']).stdout;
});
after(() => rmSync(temp, { recursive: true, force: true }));

test('tous les pièges sont trouvés', () => {
  const missing = TRAPS.filter(([file, rule]) => !result.findings.some((f) => rule.test(f.rule) && [f, ...f.also].some((p) => p.file === file)));
  assert.deepEqual(missing, []);
});
test('le secret effacé est retrouvé dans l\'historique', () => {
  assert.ok(result.findings.some((f) => f.file === 'ancien.sh' && f.commit));
});
test('aucune fausse alerte ni doublon', () => {
  const extra = result.findings.filter((f) => !f.commit && !TRAPS.some(([file, rule]) => f.file === file && rule.test(f.rule)));
  assert.deepEqual(extra, []);
  assert.equal(result.findings.length, TRAPS.length + 1 - 2, 'la carte et l\'IBAN, présents deux fois chacun, sont réunis');
});
test('aucune valeur sensible n\'apparaît dans les résultats', () => {
  for (const [name, value] of Object.entries(VALUES)) assert.ok(!output.includes(value), name);
});
test('deux analyses donnent le même résultat', async () => {
  const ids = (r: ScanResult): string[] => r.findings.map((f) => f.id);
  const others = await Promise.all([1, 2, 3, 4].map(() => scan(root, { history: true })));
  for (const other of others) assert.deepEqual(ids(other), ids(result));
});
test('les numéros de ligne sont justes', () => {
  const line = (file: string, rule: RegExp): number | undefined => result.findings.find((f) => f.file === file && rule.test(f.rule))?.line;
  assert.equal(line('config/paiement.php', /stripe/), 3);
  assert.equal(line('exports/avances.csv', /carte/), 3);
  assert.equal(line('docker-compose.yml', /mot/), 4);
  assert.equal(line('outils/sauvegarde.ps1', /mot/), 2);
});
