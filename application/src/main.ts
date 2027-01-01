import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, isAbsolute } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell, utilityProcess, type UtilityProcess } from 'electron';
import { addWorkflow, githubState, guardSettings, guardState, home, installGuard, isInstalled, removeGuard, removeWorkflow, SEVERITIES, setIgnored, TOOL_NAMES, TOOLS, vulnerabilityListDate, DATA_KINDS } from '../../moteur/src/index.ts';
import { ACTIONS, type Actions, type AppState, type GithubState, type GuardState, type Job, type Picked, type Project, type Step, type WorkerMessage } from './shared.ts';
import { detectTech, load, markIgnored, markOpen, save, withResult } from './store.ts';

// Les données vont à côté des outils, dans le dossier personnel, et y restent si l'application est désinstallée.
const folder = process.env.AEGIS_DONNEES ?? join(home(), 'application');
app.setPath('userData', folder);
const file = join(folder, 'projets.json');
if (!app.requestSingleInstanceLock()) app.exit();

declare const __ACTION__: string;
const action = process.env.AEGIS_ACTION ?? __ACTION__;
const { saved, notice } = load(file);
let window: BrowserWindow | undefined, picked: Picked | null = null;
const jobs = new Map<string, Step>(), queue: string[] = [];
let scanning: { id: string; child: UtilityProcess; stopped: boolean } | undefined, installing: UtilityProcess | undefined;
let install: AppState['install'], installError: string | undefined, installStopped = false, hasVsCode = false, quitting = false;

const protection = new Map<string, { guard: GuardState; github: GithubState }>();
/** Relit l'état réel des projets : un hook ou un fichier peut avoir été changé ailleurs. */
async function refreshProtection(): Promise<void> {
  await Promise.all(saved.projects.map(async ({ id, root }) => {
    if (!existsSync(root)) return void protection.delete(id);
    const [guard, github] = await Promise.all([guardState(root), githubState(root, action)]).catch(() => ['sans-git', 'sans-github'] as const);
    protection.set(id, { guard, github });
  }));
  publish();
}
/** Les commits utilisent une copie du moteur à un endroit fixe, qui survit au déplacement de l'application. */
const guardCli = join(dirname(guardSettings()), 'app', 'aegis.mjs');
function updateGuard(): void {
  cpSync(join(import.meta.dirname, '../garde'), dirname(guardSettings()), { recursive: true });
  saveGuardSettings();
}
function saveGuardSettings(): void {
  mkdirSync(dirname(guardSettings()), { recursive: true });
  writeFileSync(guardSettings(), JSON.stringify({ seuil: saved.settings.level, sans: saved.settings.without }));
}

function currentState(): AppState {
  const date = vulnerabilityListDate();
  return {
    projects: saved.projects.map((p) => ({ ...p, missing: !existsSync(p.root), ...protection.get(p.id) })), settings: saved.settings, jobs: Object.fromEntries(jobs),
    tools: TOOL_NAMES.map((name) => ({ name, label: TOOLS[name].label, role: TOOLS[name].role, version: TOOLS[name].version, ready: isInstalled(name) })),
    canUseGithub: Boolean(action), hasVsCode, ...(date && { listDate: date.toISOString() }), ...(install && { install }), ...(installError && { installError }), ...(notice && { notice }),
  };
}
const publish = (): void => { if (window && !window.isDestroyed()) window.webContents.send('state', currentState()); };
const changed = (): void => { save(file, saved); publish(); };

const find = (id: string): Project => {
  const project = saved.projects.find((p) => p.id === id);
  if (!project) throw new Error('Ce projet n\'est plus dans la liste.');
  return project;
};
const replace = (project: Project): void => { saved.projects = saved.projects.map((p) => (p.id === project.id ? project : p)); };

/** Lance un travail à part. `onEnd` reçoit toujours une réponse, même si le processus s'arrête brutalement. */
function start(job: Job, onProgress: (message: WorkerMessage) => void, onEnd: (message: Extract<WorkerMessage, { type: 'scanned' | 'done' | 'error' }>) => void): UtilityProcess {
  const child = utilityProcess.fork(join(import.meta.dirname, 'worker.js'), [], { serviceName: 'Analyse Aegis' });
  let ended = false;
  const end = (message: Parameters<typeof onEnd>[0]): void => { if (ended) return; ended = true; child.kill(); onEnd(message); };
  child.on('message', (message: WorkerMessage) => { if (message.type === 'step' || message.type === 'download') onProgress(message); else end(message); });
  child.on('exit', () => end({ type: 'error', message: 'Le travail s\'est arrêté tout seul. Relance-le.' }));
  child.postMessage(job);
  return child;
}

function nextScan(): void {
  if (scanning || quitting) return;
  const id = queue.shift();
  if (!id) return;
  const project = find(id), { history } = project, { without } = saved.settings, scope = JSON.stringify([history, without]);
  jobs.set(id, 'fichiers');
  const child = start({ type: 'scan', root: project.root, history, without }, (m) => { if (m.type === 'step' && !scanning?.stopped) { jobs.set(id, m.step); publish(); } }, (m) => {
    // Après un arrêt demandé, le même projet peut déjà attendre une nouvelle analyse.
    const asked = !scanning?.stopped;
    scanning = undefined;
    if (asked) jobs.delete(id);
    const now = saved.projects.find((p) => p.id === id);
    if (now && asked && m.type === 'scanned') replace({ ...withResult(now, m.result, scope), tech: detectTech(now.root), isGit: existsSync(join(now.root, '.git')) });
    else if (now && asked && m.type === 'error') replace({ ...now, error: m.message });
    changed();
    nextScan();
  });
  scanning = { id, child, stopped: false };
  publish();
}
function stopScan(id: string): void {
  // L'outil reçoit l'ordre de s'arrêter et efface lui-même ses copies temporaires.
  jobs.delete(id);
  if (queue.includes(id)) queue.splice(queue.indexOf(id), 1);
  if (scanning?.id === id) { scanning.stopped = true; scanning.child.postMessage('stop'); }
  publish();
}
function startInstall(type: 'install' | 'refresh'): void {
  if (installing) return;
  installError = undefined;
  installStopped = false;
  install = { label: 'Préparation', received: 0 };
  installing = start({ type }, (m) => { if (m.type === 'download') { const { type: _type, ...progress } = m; install = progress; publish(); } }, (m) => {
    installing = install = undefined;
    if (m.type === 'error' && !installStopped) installError = m.message;
    publish();
  });
  publish();
}

const actions: { [K in keyof Actions]: (...args: Parameters<Actions[K]>) => ReturnType<Actions[K]> | Promise<ReturnType<Actions[K]>> } = {
  state: currentState,
  async pickFolder() {
    const { filePaths: [path] } = await dialog.showOpenDialog(window!, { title: 'Choisir le dossier du projet', buttonLabel: 'Choisir ce dossier', properties: ['openDirectory'] });
    if (!path) return null;
    const root = realpathSync(path);
    return picked = { root, name: basename(root) || root, tech: detectTech(root), isGit: existsSync(join(root, '.git')), known: saved.projects.some((p) => p.root === root) };
  },
  async addPicked(history, guard) {
    if (!picked) throw new Error('Choisis d\'abord un dossier.');
    const { root, name, tech, isGit } = picked;
    picked = null;
    let project = saved.projects.find((p) => p.root === root);
    if (!project) saved.projects.push(project = { id: randomUUID(), root, name, tech, isGit, history: Boolean(history), fixed: [], past: [] });
    actions.scan(project.id);
    changed();
    // Un projet qui gère déjà ses hooks est ajouté quand même : la page Protection explique quoi faire.
    if (guard && isGit && await guardState(root) === 'inactive') { updateGuard(); await installGuard(root, guardCli); }
    await refreshProtection();
    return project.id;
  },
  removeProject(id) {
    stopScan(id);
    saved.projects = saved.projects.filter((p) => p.id !== id);
    changed();
  },
  setHistory(id, on) { replace({ ...find(id), history: Boolean(on) }); changed(); },
  async setGuard(id, on) {
    const { root } = find(id);
    if (on) { updateGuard(); await installGuard(root, guardCli); } else await removeGuard(root);
    await refreshProtection();
  },
  async setGithub(id, on) {
    await (on ? addWorkflow(find(id).root, action) : removeWorkflow(find(id).root));
    await refreshProtection();
  },
  scan(id) {
    find(id);
    if (jobs.has(id)) return;
    jobs.set(id, 'attente');
    queue.push(id);
    publish();
    nextScan();
  },
  stopScan,
  ignore(id, finding, reason) {
    const project = find(id);
    if (!project.result?.findings.some((f) => f.id === finding)) throw new Error('Ce problème n\'est plus dans la liste.');
    if (typeof reason !== 'string' || !reason.trim()) throw new Error('Écris une raison pour pouvoir la retrouver plus tard.');
    setIgnored(project.root, finding, reason);
    replace({ ...project, result: markIgnored(project.result, finding, reason.trim()) });
    changed();
  },
  reopen(id, finding) {
    const project = find(id), ignored = project.result?.ignored.find((f) => f.id === finding);
    if (!project.result || !ignored) throw new Error('Ce problème n\'est plus dans la liste.');
    setIgnored(project.root, ignored.ignoredAs ?? finding);
    replace({ ...project, result: markOpen(project.result, finding) });
    changed();
  },
  async openFile(id, finding) {
    const { root, result } = find(id), f = [...result?.findings ?? [], ...result?.ignored ?? []].find((x) => x.id === finding);
    if (!f) throw new Error('Ce problème n\'est plus dans la liste.');
    const path = join(root, f.file), inside = relative(root, path);
    if (inside.startsWith('..') || isAbsolute(inside) || !existsSync(path)) throw new Error('Ce fichier n\'existe plus. Relance l\'analyse.');
    if (hasVsCode) await shell.openExternal(`vscode://file/${path.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/').replace('%3A', ':')}:${f.line}`);
    else shell.showItemInFolder(path);
  },
  saveSettings({ theme, without, level }) {
    saved.settings = { theme: theme === 'clair' ? 'clair' : 'sombre', without: DATA_KINDS.filter((k) => without.includes(k)), level: SEVERITIES.find((s) => s === level) ?? 'urgent' };
    saveGuardSettings();
    nativeTheme.themeSource = theme === 'clair' ? 'light' : 'dark';
    changed();
  },
  installTools: () => startInstall('install'),
  refreshList: () => startInstall('refresh'),
  stopInstall() { installStopped = true; installing?.kill(); },
};

function open(): void {
  const dark = saved.settings.theme === 'sombre';
  nativeTheme.themeSource = dark ? 'dark' : 'light';
  window = new BrowserWindow({
    width: 1360, height: 900, minWidth: 420, minHeight: 480, show: false, title: 'Aegis', backgroundColor: dark ? '#17181a' : '#f6f6f4', icon: join(import.meta.dirname, '../ui/icone.png'),
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.once('ready-to-show', () => window?.show());
  // La fenêtre n'affiche que l'application : aucun lien ne peut l'emmener ailleurs.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  void window.loadFile(join(import.meta.dirname, '../ui/index.html'));
}

app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  installing?.kill();
  if (!scanning) return;
  // Laisse à l'analyse en cours le temps d'effacer ses copies temporaires.
  event.preventDefault();
  scanning.child.on('exit', () => app.quit());
  scanning.child.postMessage('stop');
  setTimeout(() => app.exit(), 5000);
});

// Pas de « await » ici : Electron n'est prêt qu'une fois ce fichier entièrement chargé.
void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  // L'interface n'a besoin d'aucun site : tout accès au réseau depuis la fenêtre est coupé.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, answer) => answer({ cancel: true }));
  hasVsCode = Boolean(app.getApplicationNameForProtocol('vscode://'));
  for (const name of ACTIONS) ipcMain.handle(name, async (event, ...args) => {
    if (event.sender !== window?.webContents) throw new Error('Demande refusée.');
    return (actions[name] as (...a: unknown[]) => unknown)(...args);
  });
  // Un projet sur un disque débranché doit apparaître comme tel au retour sur la fenêtre.
  app.on('browser-window-focus', () => void refreshProtection());
  open();
  // Une nouvelle version de l'application met aussi à jour la copie utilisée par les commits.
  if (existsSync(guardCli)) updateGuard();
  void refreshProtection();
});
