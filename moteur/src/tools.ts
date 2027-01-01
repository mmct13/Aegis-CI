import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AegisError } from './types.ts';

const run = promisify(execFile);
export const home = (): string => process.env.AEGIS_HOME ?? join(homedir(), '.aegis');
/** Réglages choisis dans l'application, repris par la vérification des commits. */
export const guardSettings = (): string => join(home(), 'garde', 'reglages.json');
const downloads = (): string => join(home(), 'telechargements');

export const TOOL_NAMES = ['gitleaks', 'trivy', 'opengrep'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
interface Tool { label: string; role: string; version: string; url: string; archives: Record<string, [file: string, sha256: string, size: number]> }

/** Versions, tailles et empreintes SHA-256 officielles. À mettre à jour ensemble. */
export const TOOLS: Record<ToolName, Tool> = {
  gitleaks: {
    label: 'Gitleaks', role: 'secrets', version: '8.30.1', url: 'https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_',
    archives: {
      'win32-x64': ['windows_x64.zip', 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e', 8.4],
      'win32-arm64': ['windows_arm64.zip', 'b95f5e4f5c425cedca7ee203d9afd29597e692c4924a12ed42f970537c72cc0f', 7.7],
      'linux-x64': ['linux_x64.tar.gz', '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb', 8.2],
      'linux-arm64': ['linux_arm64.tar.gz', 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080', 7.6],
      'darwin-x64': ['darwin_x64.tar.gz', 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709', 8.4],
      'darwin-arm64': ['darwin_arm64.tar.gz', 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5', 7.9],
    },
  },
  trivy: {
    label: 'Trivy', role: 'dépendances et Docker', version: '0.77.0', url: 'https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_',
    archives: {
      'win32-x64': ['windows-64bit.zip', 'a9edb7f1fa8cc1617368dc9012a949448f37e0649f3995028bf15d0915115ceb', 54],
      'linux-x64': ['Linux-64bit.tar.gz', 'c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6', 53],
      'linux-arm64': ['Linux-ARM64.tar.gz', 'fd74c0251b136a68532f1cdbe38c3a52c2da1b4f11b0b81f643babfbc36ca595', 48],
      'darwin-x64': ['macOS-64bit.tar.gz', '80418b41b3371b2013a28d438f6051e0d430ba6619a71efb4bcb423b367fdfd7', 54],
      'darwin-arm64': ['macOS-ARM64.tar.gz', '83a0ed9b360e31c07b9bdfed3dadea01136f83fbe3b7f6f57112b2aa033783c5', 50],
    },
  },
  opengrep: {
    label: 'Opengrep', role: 'code', version: '2.1.0', url: 'https://github.com/opengrep/opengrep/releases/download/v2.1.0/opengrep_',
    archives: {
      'win32-x64': ['windows_x86.zip', 'de250811f7209619e4fdafff55e5f13cb24a70c9cb0ea86435c2c92393ea04ab', 44],
      'linux-x64': ['linux_x86', 'd6a68a84c01a3d8ee933f60847decf1b4d0fd7791a26833b32b95922baf28974', 162],
      'linux-arm64': ['linux_aarch64', '3abfc87d66f208efd143a1b408d489af934cea7d9968ab1f37dca001f9886092', 166],
      'darwin-x64': ['osx_x86', '4009b6fa5c45e027835b54837eedf7aa5ea7d778c77a9f98f27cfbc463b2a0da', 167],
      'darwin-arm64': ['osx_arm64', '0beb60121c3f1702c0aee34c0a7ca02599902f16676f54e4a95f317838f19bdd', 176],
    },
  },
};

const toolFolder = (name: ToolName): string => join(home(), 'outils', `${name}-${TOOLS[name].version}`);
export const toolPath = (name: ToolName): string => join(toolFolder(name), process.platform === 'win32' ? `${name}.exe` : name);
export const isInstalled = (name: ToolName): boolean => existsSync(toolPath(name));

const stopSignal = new AsyncLocalStorage<AbortSignal | undefined>();
/** Tout outil lancé pendant `work` s'arrête avec ce signal. */
export const withSignal = <T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> => stopSignal.run(signal, work);

export async function runTool(name: ToolName, args: string[], cwd: string, minutes = 0): Promise<string> {
  const signal = stopSignal.getStore();
  const { stdout } = await run(toolPath(name), args, { cwd, maxBuffer: 512 * 1024 * 1024, windowsHide: true, timeout: minutes * 60_000, ...(signal && { signal }) });
  return stdout;
}

export type OnDownload = (received: number, total: number | undefined) => void;

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Télécharge en reprenant là où une coupure a arrêté, même lors d'un lancement précédent, puis contrôle l'empreinte. */
export async function download(url: string, expected: string, name: string, onDownload?: OnDownload, headers: Record<string, string> = {}, wait = 2000): Promise<string> {
  await mkdir(downloads(), { recursive: true });
  const path = join(downloads(), `${name}.partiel`);
  const sizeOf = async (): Promise<number> => (await stat(path).catch(() => undefined))?.size ?? 0;
  let failures = 0, restarted = false;
  for (;;) {
    const have = await sizeOf();
    const abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), 30_000);
    try {
      const response = await fetch(url, { headers: { ...headers, ...(have && { range: `bytes=${have}-` }) }, signal: abort.signal });
      if (response.status !== 416) {
        if (!response.ok || !response.body) throw Object.assign(new Error(`réponse ${response.status}`), { fatal: response.status >= 400 && response.status < 500 && response.status !== 429 });
        const resumed = response.status === 206;
        let received = resumed ? have : 0;
        const length = Number(response.headers.get('content-length')), total = length ? received + length : undefined;
        const file = await open(path, resumed ? 'a' : 'w');
        try {
          for await (const chunk of response.body) {
            clearTimeout(timer);
            timer = setTimeout(() => abort.abort(), 30_000);
            await file.write(chunk);
            onDownload?.(received += chunk.length, total);
          }
        } finally {
          await file.close();
        }
      }
      if (await sha256(path) === expected) return path;
      await rm(path, { force: true });
      // Un fichier partiel abîmé mérite un nouvel essai complet ; un fichier complet et faux, non.
      if (!have || restarted) throw Object.assign(new AegisError(`Le fichier reçu (${name}) n'a pas l'empreinte attendue. Rien n'a été installé.`), { fatal: true });
      restarted = true;
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e instanceof AegisError ? e : new AegisError(`Téléchargement impossible (${name}) : ${(e as Error).message}`);
      failures = await sizeOf() > have ? 0 : failures + 1;
      if (failures >= 5) throw new AegisError(`Téléchargement interrompu (${name}). Relance la même commande : elle reprendra où elle s'est arrêtée.`);
      await new Promise((done) => setTimeout(done, wait));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function extract(archive: string, folder: string): Promise<void> {
  // Le tar fourni avec Windows sait lire les .zip, pas celui de Git Bash.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await run(tar, ['-xf', archive, '-C', folder], { windowsHide: true });
}

export async function installTool(name: ToolName, onDownload?: OnDownload): Promise<string> {
  const target = toolPath(name);
  if (existsSync(target)) return target;
  const tool = TOOLS[name], archive = tool.archives[`${process.platform}-${process.arch}`];
  if (!archive) throw new AegisError(`${tool.label} n'existe pas pour ce système (${process.platform}-${process.arch}).`);
  const [file, hash] = archive;
  const path = await download(tool.url + file, hash, `${name}-${tool.version}`, onDownload);
  // Préparation à côté, puis renommage : une installation interrompue ne laisse pas d'outil incomplet.
  const folder = toolFolder(name), temp = folder + '.tmp';
  if (/\.(zip|tar\.gz)$/.test(file)) await extract(path, temp);
  else {
    await rm(temp, { recursive: true, force: true });
    await mkdir(temp, { recursive: true });
    await rename(path, join(temp, name));
  }
  if (process.platform !== 'win32') await chmod(join(temp, name), 0o755);
  await rm(folder, { recursive: true, force: true });
  await rename(temp, folder);
  await rm(path, { force: true });
  return target;
}

// ---- Liste des failles connues (base de Trivy) ----

const REGISTRY = 'https://ghcr.io/v2/aquasecurity/trivy-db';
export const trivyCache = (): string => join(home(), 'trivy');

/** Date de la liste installée, ou `undefined` si elle manque. */
export function vulnerabilityListDate(): Date | undefined {
  try {
    const folder = join(trivyCache(), 'db');
    if (!existsSync(join(folder, 'trivy.db'))) return undefined;
    const date = new Date(JSON.parse(readFileSync(join(folder, 'metadata.json'), 'utf8')).UpdatedAt);
    return Number.isNaN(date.getTime()) ? undefined : date;
  } catch {
    return undefined;
  }
}

/** Récupère la liste des failles. Rien sur les projets analysés n'est envoyé. */
export async function updateVulnerabilityList(onDownload?: OnDownload): Promise<Date> {
  let headers: Record<string, string>, digest: string;
  try {
    const json = async (url: string, init?: RequestInit): Promise<any> => {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`réponse ${response.status}`);
      return response.json();
    };
    const { token } = await json('https://ghcr.io/token?service=ghcr.io&scope=repository:aquasecurity/trivy-db:pull');
    headers = { authorization: `Bearer ${token}` };
    const manifest = await json(`${REGISTRY}/manifests/2`, { headers: { ...headers, accept: 'application/vnd.oci.image.manifest.v1+json' } });
    digest = String(manifest.layers[0].digest).replace('sha256:', '');
    if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error('réponse inattendue');
  } catch (e) {
    throw new AegisError(`La liste des failles est injoignable : ${(e as Error).message}`);
  }
  // La liste change plusieurs fois par jour : on termine un téléchargement récent au lieu de repartir de zéro.
  await mkdir(downloads(), { recursive: true });
  for (const file of await readdir(downloads())) {
    const old = file.match(/^failles-([0-9a-f]{64})\.partiel$/)?.[1];
    if (!old || old === digest) continue;
    const age = Date.now() - (await stat(join(downloads(), file))).mtimeMs;
    if (age < 24 * 3600_000) digest = old;
    else await rm(join(downloads(), file), { force: true });
  }
  let path: string;
  try {
    path = await download(`${REGISTRY}/blobs/sha256:${digest}`, digest, `failles-${digest}`, onDownload, headers);
  } catch (e) {
    // Une ancienne version peut avoir été retirée : le prochain lancement prendra la nouvelle.
    if ((e as Error).message.includes('réponse 404')) await rm(join(downloads(), `failles-${digest}.partiel`), { force: true });
    throw e;
  }
  const folder = join(trivyCache(), 'db'), temp = folder + '.tmp';
  await extract(path, temp);
  const metadata = JSON.parse(readFileSync(join(temp, 'metadata.json'), 'utf8'));
  await writeFile(join(temp, 'metadata.json'), JSON.stringify({ ...metadata, DownloadedAt: new Date().toISOString() }));
  await rm(folder, { recursive: true, force: true });
  await rename(temp, folder);
  await rm(path, { force: true });
  return vulnerabilityListDate() ?? (() => { throw new AegisError('La liste des failles reçue est illisible.'); })();
}
