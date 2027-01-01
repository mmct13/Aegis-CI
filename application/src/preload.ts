import { contextBridge, ipcRenderer } from 'electron';
import { ACTIONS, type AppState } from './shared.ts';

contextBridge.exposeInMainWorld('aegis', {
  ...Object.fromEntries(ACTIONS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
  onState: (listener: (state: AppState) => void) => { ipcRenderer.on('state', (_event, state) => listener(state)); },
});
