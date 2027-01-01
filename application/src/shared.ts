/** Ce que l'application et sa fenêtre s'échangent. */
import type { DataKind } from '../../moteur/src/config.ts';
import type { GithubState } from '../../moteur/src/github.ts';
import type { GuardState } from '../../moteur/src/hook.ts';
import type { ToolName } from '../../moteur/src/tools.ts';
import type { CheckId, Finding, ScanResult, Severity } from '../../moteur/src/types.ts';

export type { CheckId, DataKind, Finding, ScanResult, Severity, ToolName, GuardState, GithubState };
export type Step = 'attente' | 'fichiers' | CheckId;

export interface Project {
  id: string;
  root: string;
  name: string;
  tech: string[];
  isGit: boolean;
  /** Cherche aussi les secrets dans les anciens commits. */
  history: boolean;
  result?: ScanResult;
  /** Réglages de la dernière analyse : deux analyses ne se comparent que s'ils sont identiques. */
  scope?: string;
  fixed: (Finding & { fixedAt: string })[];
  past: ({ date: string; incomplete: boolean } & Record<Severity, number>)[];
  /** Dernière analyse échouée. */
  error?: string;
}
export interface Settings { theme: 'sombre' | 'clair'; without: DataKind[]; /** Gravité qui bloque un commit. */ level: Severity }

export interface AppState {
  projects: (Project & { missing: boolean; guard?: GuardState; github?: GithubState })[];
  settings: Settings;
  jobs: Record<string, Step>;
  tools: { name: ToolName; label: string; role: string; version: string; ready: boolean }[];
  /** Date de la liste des failles installée. */
  listDate?: string;
  install?: { label: string; received: number; total?: number };
  installError?: string;
  /** Faux tant que cette version d'Aegis n'est pas en ligne : GitHub ne pourrait pas l'utiliser. */
  canUseGithub: boolean;
  hasVsCode: boolean;
  notice?: string;
}

export interface Picked { root: string; name: string; tech: string[]; isGit: boolean; known: boolean }

/** Actions offertes à la fenêtre. Elle ne désigne un projet que par son identifiant, jamais par un chemin. */
export interface Actions {
  state(): AppState;
  pickFolder(): Picked | null;
  /** Ajoute le dossier choisi juste avant avec pickFolder, et lance son analyse. */
  addPicked(history: boolean, guard: boolean): Promise<string>;
  removeProject(id: string): void;
  setHistory(id: string, on: boolean): void;
  setGuard(id: string, on: boolean): void;
  setGithub(id: string, on: boolean): void;
  scan(id: string): void;
  stopScan(id: string): void;
  ignore(id: string, finding: string, reason: string): void;
  reopen(id: string, finding: string): void;
  openFile(id: string, finding: string): void;
  saveSettings(settings: Settings): void;
  installTools(): void;
  refreshList(): void;
  stopInstall(): void;
}
export type Api = { [K in keyof Actions]: (...args: Parameters<Actions[K]>) => Promise<Awaited<ReturnType<Actions[K]>>> } & { onState(listener: (state: AppState) => void): void };
export const ACTIONS: (keyof Actions)[] = ['state', 'pickFolder', 'addPicked', 'removeProject', 'setHistory', 'setGuard', 'setGithub', 'scan', 'stopScan', 'ignore', 'reopen', 'openFile', 'saveSettings', 'installTools', 'refreshList', 'stopInstall'];

/** Travail confié à un processus à part, pour que la fenêtre ne se fige jamais. */
export type Job = { type: 'scan'; root: string; history: boolean; without: DataKind[] } | { type: 'install' } | { type: 'refresh' };
export type WorkerMessage =
  | { type: 'step'; step: Step } | { type: 'download'; label: string; received: number; total?: number }
  | { type: 'scanned'; result: ScanResult } | { type: 'done' } | { type: 'error'; message: string };
