/** Construit l'application dans build/ : npm run build */
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const here = import.meta.dirname, out = join(here, 'build');
rmSync(out, { recursive: true, force: true });
const common = { configFile: false, logLevel: 'warn' } as const;
const node = (entry: Record<string, string>, format: 'es' | 'cjs', extension: string) => build({
  ...common, root: here, ssr: { noExternal: true, external: ['electron'] },
  build: { ssr: true, outDir: join(out, 'app'), emptyOutDir: false, target: 'node24', rollupOptions: { input: entry, external: ['electron'], output: { format, entryFileNames: `[name].${extension}`, chunkFileNames: `[name].${extension}` } } },
});
await Promise.all([
  build({ ...common, root: join(here, 'src/ui'), base: './', plugins: [react()], build: { outDir: join(out, 'ui'), emptyOutDir: true, assetsInlineLimit: 0 } }),
  node({ main: join(here, 'src/main.ts'), worker: join(here, 'src/worker.ts') }, 'es', 'js'),
  node({ preload: join(here, 'src/preload.ts') }, 'cjs', 'cjs'),
]);
// Le moteur lit ses règles dans « ../regles ».
cpSync(join(here, '../moteur/regles'), join(out, 'regles'), { recursive: true });
