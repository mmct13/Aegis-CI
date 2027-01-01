import { AegisError, installTool, isInstalled, scan, TOOL_NAMES, TOOLS, updateVulnerabilityList, vulnerabilityListDate, type OnDownload } from '../../moteur/src/index.ts';
import type { Job, WorkerMessage } from './shared.ts';

const port = process.parentPort;
const send = (message: WorkerMessage): void => port.postMessage(message);
const stop = new AbortController();

function onDownload(label: string): OnDownload {
  let last = 0;
  send({ type: 'download', label, received: 0 });
  return (received, total) => {
    if (Date.now() - last < 250) return;
    last = Date.now();
    send({ type: 'download', label, received, ...(total && { total }) });
  };
}

async function work(job: Job): Promise<void> {
  if (job.type === 'scan') {
    const result = await scan(job.root, { history: job.history, without: job.without, signal: stop.signal, onProgress: (step) => send({ type: 'step', step }) });
    return send({ type: 'scanned', result });
  }
  if (job.type === 'install') for (const name of TOOL_NAMES) if (!isInstalled(name)) await installTool(name, onDownload(TOOLS[name].label));
  if (job.type === 'refresh' || !vulnerabilityListDate()) await updateVulnerabilityList(onDownload('Liste des failles'));
  send({ type: 'done' });
}

port.on('message', ({ data }: { data: Job | 'stop' }) => {
  if (data === 'stop') return stop.abort();
  work(data).catch((e) => send({ type: 'error', message: e instanceof AegisError ? e.message : `Erreur inattendue : ${(e as Error).message}` }));
});
