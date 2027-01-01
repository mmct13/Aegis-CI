import { LineCounter, parseDocument, isMap, isScalar, isSeq } from 'yaml';
import type { SourceFile } from './files.ts';
import { DEV_FILE } from './rules.ts';
import type { RawFinding, Severity } from './types.ts';

const DATABASE = /(?:^|\/)(?:postgres|postgis|mysql|mariadb|mongo|redis|valkey|elasticsearch|opensearch|mssql|memcached|rabbitmq|clickhouse)[\w-]*(?::|@|$)/i;
const LOCAL = /^(?:127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/;

/** Trivy ne lit pas les fichiers compose : ces quatre contrôles sont les nôtres. */
export function scanCompose(file: SourceFile): { findings: RawFinding[]; problem?: string } {
  const lines = new LineCounter(), doc = parseDocument(file.text, { lineCounter: lines, merge: true });
  if (doc.errors.length) return { findings: [], problem: `${file.path} est illisible` };
  const findings: RawFinding[] = [], dev = DEV_FILE.test(file.path);
  const add = (node: unknown, rule: string, severity: Severity, title: string, why: string, fix: string[]): void => {
    const offset = (node as { range?: [number, number, number] | null })?.range?.[0] ?? 0;
    findings.push({ check: 'docker', category: 'Docker', rule, severity: dev ? 'mineur' : severity, title, file: file.path, line: lines.linePos(offset).line, secrets: [], masked: '', why, fix });
  };
  const services = doc.get('services');
  if (!isMap(services)) return { findings };
  for (const pair of services.items) {
    const service = pair.value, name = String(isScalar(pair.key) ? pair.key.value : pair.key);
    if (!isMap(service)) continue;
    if (service.get('privileged') === true) add(service.get('privileged', true), 'compose-privileged', 'important', `Le service ${name} a tous les droits sur la machine`,
      'Avec « privileged », quelqu\'un qui entre dans ce conteneur contrôle aussi la machine qui l\'héberge.', ['Retire privileged.', 'Si un droit précis manque, ajoute seulement celui-là avec cap_add.']);
    if (service.get('network_mode') === 'host') add(service.get('network_mode', true), 'compose-reseau', 'mineur', `Le service ${name} partage le réseau de la machine`,
      'Le conteneur voit tous les services de la machine, et tous ses ports sont ouverts.', ['Retire network_mode et ouvre seulement les ports utiles avec ports.']);
    const volumes = service.get('volumes');
    if (isSeq(volumes)) for (const item of volumes.items) {
      const source = isMap(item) ? String(item.get('source') ?? '') : String(isScalar(item) ? item.value : '').split(':')[0]!;
      if (/docker\.sock$/.test(source)) add(item, 'compose-docker-sock', 'important', `Le service ${name} peut commander Docker`,
        'Ce fichier donne le contrôle de Docker, donc de toute la machine, même en lecture seule.', ['Retire ce volume si le service peut s\'en passer.', 'Sinon, place un filtre devant, comme docker-socket-proxy.']);
    }
    const ports = service.get('ports');
    if (DATABASE.test(String(service.get('image') ?? '')) && isSeq(ports)) for (const item of ports.items) {
      const text = isScalar(item) ? String(item.value) : '', host = isMap(item) ? item.get('host_ip') : text.match(/^(\[.*?\]|[\d.]+|localhost):[^:]*:/)?.[1];
      if (!LOCAL.test(String(host ?? ''))) add(item, 'compose-port-base', 'important', `La base de données ${name} est ouverte au réseau`,
        'Ce port est joignable par les autres machines, et Docker contourne souvent le pare-feu. Les bases ouvertes sont attaquées en permanence.', ['Retire ports : les autres services du fichier atteignent déjà la base par son nom.', 'Pour y accéder depuis ta machine seulement, écris l\'adresse 127.0.0.1 devant les ports : "127.0.0.1:5432:5432", par exemple.']);
    }
  }
  return { findings };
}
