import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { CheckResult, Finding, ScanResult } from '../../moteur/src/types.ts';
import type { Project } from '../src/shared.ts';
import { detectTech, load, markIgnored, markOpen, save, withResult } from '../src/store.ts';

const temp = mkdtempSync(join(tmpdir(), 'aegis-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const finding = (id: string, severity: Finding['severity'] = 'urgent'): Finding => ({ id, check: 'code', rule: 'r', severity, category: 'Code', title: id, file: 'a.js', line: 1, excerpt: '', also: [], why: '', fix: [] });
const result = (findings: Finding[], check: Partial<CheckResult> = {}, excluded = 0): ScanResult => ({
  version: 1, project: 'p', root: temp, date: new Date().toISOString(), durationMs: 1, files: { scanned: 1, binary: 0, tooLarge: [], unreadable: [], excluded },
  checks: [{ id: 'code', name: 'Code', state: findings.length ? 'problemes' : 'rien-trouve', count: findings.length, ...check }], findings, ignored: [], grade: 'D', incomplete: false, warnings: [],
});
const project: Project = { id: 'x', root: temp, name: 'p', tech: [], isGit: false, history: false, fixed: [], past: [] };
const first = withResult(project, result([finding('a'), finding('b')]), 's');

test('un problème disparu est corrigé, et redevient ouvert s\'il revient', () => {
  const next = withResult(first, result([finding('a')]), 's');
  assert.deepEqual(next.fixed.map((f) => f.id), ['b']);
  assert.equal(next.past.length, 2);
  assert.deepEqual(withResult(next, result([finding('a'), finding('b')]), 's').fixed, []);
});
test('un problème n\'est jamais dit corrigé si l\'analyse a moins cherché', () => {
  assert.deepEqual(withResult(first, result([], { state: 'non-verifie', reason: 'Opengrep absent' }), 's').fixed, []);
  assert.deepEqual(withResult(first, result([]), 'autres réglages').fixed, []);
  assert.deepEqual(withResult(first, result([], {}, 3), 's').fixed, []);
  // Une limite déjà présente avant ne change rien.
  const partial = { state: 'non-verifie', reason: 'Dart non pris en charge' } as const;
  assert.equal(withResult(withResult(project, result([finding('a')], partial), 's'), result([], partial), 's').fixed.length, 1);
});
test('ignorer puis rouvrir recalcule la note', () => {
  const ignored = markIgnored(result([finding('a')]), 'a', 'test');
  assert.deepEqual([ignored.grade, ignored.checks[0]!.state, ignored.ignored[0]!.ignoredBecause], ['A', 'rien-trouve', 'test']);
  const open = markOpen(ignored, 'a');
  assert.deepEqual([open.grade, open.findings.length, open.findings[0]!.ignoredBecause], ['D', 1, undefined]);
});
test('la liste des projets est gardée, et un fichier abîmé est mis de côté', () => {
  const path = join(temp, 'donnees', 'projets.json');
  save(path, { projects: [project], settings: { theme: 'clair', without: ['emails'], level: 'important' } });
  assert.deepEqual(load(path).saved, { projects: [project], settings: { theme: 'clair', without: ['emails'], level: 'important' } });
  writeFileSync(path, '{"projects": [');
  assert.match(load(path).notice!, /abime/);
  assert.ok(readdirSync(join(temp, 'donnees')).some((n) => n.includes('abime')));
});
test('les technologies sont reconnues', () => {
  const root = join(temp, 'tech');
  mkdirSync(join(root, 'api'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"dependencies":{"next":"1","react":"1"}}');
  writeFileSync(join(root, 'docker-compose.yml'), '');
  writeFileSync(join(root, 'api', 'composer.json'), '{"require":{"laravel/framework":"1"}}');
  assert.deepEqual(detectTech(root), ['Next.js', 'Docker', 'Laravel']);
});
