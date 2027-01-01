import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FileSet } from '../src/files.ts';
import { loadRules, scanCode } from '../src/opengrep.ts';

const folder = join(import.meta.dirname, 'code');
const files = readdirSync(folder).map((path) => ({ path: `src/${path}`, text: readFileSync(join(folder, path), 'utf8') }));
const set = (list: typeof files): FileSet => ({ files: list, skipped: [], isGit: false, binary: 0, tooLarge: [], unreadable: [], excluded: 0, warnings: [] });

test('chaque règle trouve ses exemples, et rien d\'autre', async () => {
  const weaker: Record<string, string> = { 'js-sql-assemble': 'js-injection-sql', 'js-commande-assemblee': 'js-commande', 'py-sql-assemble': 'py-injection-sql', 'py-commande-assemblee': 'py-commande' };
  const expected: string[] = [], tested = new Set<string>();
  for (const { path, text } of files) text.split('\n').forEach((line, i) => {
    const rules = line.match(/attendu: ((?:[a-z]+(?:-[a-z]+)+ ?)+)/)?.[1]!.trim().split(' ') ?? [];
    for (const rule of rules) { tested.add(rule); if (!rules.includes(weaker[rule]!)) expected.push(`${path}:${i + 2} ${rule}`); }
  });
  const { findings, problems } = await scanCode(set(files));
  assert.deepEqual(problems, []);
  assert.deepEqual(findings.map((f) => `${f.file}:${f.line} ${f.rule}`).sort(), expected.sort());
  const { info } = await loadRules();
  const untested = [...info.keys()].filter((id) => !tested.has(id));
  assert.deepEqual(untested, [], 'règles sans exemple');
});

test('un langage non pris en charge est annoncé', async () => {
  const output = await scanCode(set([{ path: 'lib/main.dart', text: 'void main() {}' }]));
  assert.deepEqual([output.problems, output.concerned], [['Dart non pris en charge'], true]);
  assert.equal((await scanCode(set([{ path: 'a.md', text: 'x' }]))).concerned, false);
});
