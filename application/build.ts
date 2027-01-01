/** Construit l'application dans build/ : npm run build */
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const here = import.meta.dirname, out = join(here, 'build');
rmSync(out, { recursive: true, force: true });
/** Version d'Aegis que GitHub peut utiliser : le dernier commit du moteur, seulement s'il est déjà en ligne. */
function publishedAction(): string {
  const git = (...args: string[]): string => { try { return execFileSync('git', args, { cwd: join(here, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  const sha = git('log', '-1', '--format=%H', '--', 'action.yml', 'moteur'), repository = git('remote', 'get-url', 'origin').match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1];
  return sha && repository && git('ls-tree', '--name-only', sha, 'action.yml') && git('branch', '-r', '--contains', sha) ? `${repository}@${sha}` : '';
}
const common = { configFile: false, logLevel: 'warn' } as const;
const node = (entry: Record<string, string>, format: 'es' | 'cjs', extension: string, folder = 'app') => build({
  ...common, root: here, define: { __ACTION__: JSON.stringify(publishedAction()) }, ssr: { noExternal: true, external: ['electron'] },
  build: { ssr: true, outDir: join(out, folder), emptyOutDir: false, target: 'node24', rollupOptions: { input: entry, external: ['electron'], output: { format, entryFileNames: `[name].${extension}`, chunkFileNames: `[name].${extension}` } } },
});
await Promise.all([
  build({ ...common, root: join(here, 'src/ui'), base: './', plugins: [react()], build: { outDir: join(out, 'ui'), emptyOutDir: true, assetsInlineLimit: 0 } }),
  node({ main: join(here, 'src/main.ts'), worker: join(here, 'src/worker.ts') }, 'es', 'js'),
  node({ preload: join(here, 'src/preload.ts') }, 'cjs', 'cjs'),
  // Copie autonome du moteur, utilisée par les commits même quand l'application est fermée.
  node({ aegis: join(here, '../moteur/src/cli.ts') }, 'es', 'mjs', 'garde/app'),
]);
// Le moteur lit ses règles dans « ../regles ».
for (const folder of ['regles', 'garde/regles']) cpSync(join(here, '../moteur/regles'), join(out, folder), { recursive: true });
