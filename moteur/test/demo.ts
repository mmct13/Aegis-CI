/** Crée le projet piégé dans un dossier temporaire et l'analyse : npm run demo */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTrappedProject } from './projet-piege.ts';

const root = mkdtempSync(join(tmpdir(), 'aegis-demo-'));
try {
  createTrappedProject(join(root, 'boutique-piegee'));
  spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'scan', join(root, 'boutique-piegee'), '--historique', ...process.argv.slice(2)], { stdio: 'inherit' });
} finally {
  rmSync(root, { recursive: true, force: true });
}
