import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMap as isYamlMap, isSeq, parse, parseDocument } from 'yaml';
import { AegisError, SEVERITIES, type Severity } from './types.ts';

export const DATA_KINDS = ['cartes', 'iban', 'telephones', 'emails'] as const;
export type DataKind = (typeof DATA_KINDS)[number];

export interface Config {
  threshold: Severity;
  data: Record<DataKind, boolean>;
  exclude: string[];
  ignore: { id: string; reason: string }[];
  warnings: string[];
}

const KNOWN = ['seuil', 'donnees', 'exclure', 'ignorer'];
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lit aegis.yaml. Une erreur de configuration arrête l'analyse, pour ne jamais désactiver une règle par accident. */
export function loadConfig(root: string, threshold: Severity = 'urgent'): Config {
  const config: Config = {
    threshold,
    data: { cartes: true, iban: true, telephones: true, emails: true },
    exclude: [],
    ignore: [],
    warnings: [],
  };
  const path = join(root, 'aegis.yaml');
  if (!existsSync(path)) return config;

  const fail = (message: string): never => { throw new AegisError(`aegis.yaml : ${message}`); };
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`fichier illisible (${(e as Error).message.split('\n')[0]})`);
  }
  if (raw == null) return config;
  if (!isMap(raw)) return fail('le fichier doit contenir des réglages « clé: valeur ».');

  const unknown = Object.keys(raw).filter((k) => !KNOWN.includes(k));
  if (unknown.length) config.warnings.push(`aegis.yaml : réglages non reconnus et sans effet (${unknown.join(', ')}).`);

  if (raw.seuil !== undefined) config.threshold = parseSeverity(raw.seuil) ?? fail(`« seuil » doit valoir ${SEVERITIES.join(', ')}.`);
  if (raw.donnees !== undefined) {
    if (!isMap(raw.donnees)) return fail('« donnees » doit être une liste de « clé: true/false ».');
    for (const [key, value] of Object.entries(raw.donnees)) {
      if (!DATA_KINDS.includes(key as DataKind)) fail(`« donnees.${key} » n'existe pas (choix : ${DATA_KINDS.join(', ')}).`);
      if (typeof value !== 'boolean') fail(`« donnees.${key} » doit valoir true ou false.`);
      config.data[key as DataKind] = value as boolean;
    }
  }
  if (raw.exclure !== undefined) {
    if (!Array.isArray(raw.exclure) || raw.exclure.some((v) => typeof v !== 'string')) return fail('« exclure » doit être une liste de chemins.');
    config.exclude = raw.exclure;
  }
  if (raw.ignorer !== undefined) {
    if (!Array.isArray(raw.ignorer)) return fail('« ignorer » doit être une liste.');
    for (const item of raw.ignorer as unknown[]) {
      if (!isMap(item) || item.id == null) return fail('chaque élément de « ignorer » doit avoir un « id ».');
      const reason = typeof item.raison === 'string' ? item.raison.trim() : '';
      if (!reason) fail(`le problème ${String(item.id)} est ignoré sans « raison ».`);
      config.ignore.push({ id: String(item.id), reason });
    }
  }
  return config;
}

/** Ajoute un problème à « ignorer » dans aegis.yaml, ou l'en retire sans raison donnée. Le reste du fichier et ses commentaires sont gardés. */
export function setIgnored(root: string, id: string, reason?: string): void {
  loadConfig(root); // Un fichier invalide n'est jamais réécrit.
  const path = join(root, 'aegis.yaml'), text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const doc = parseDocument(text);
  if (!isYamlMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  const current = doc.get('ignorer'), list = isSeq(current) ? current : doc.createNode([]);
  list.items = list.items.filter((item) => !(isYamlMap(item) && String(item.get('id')) === id));
  if (reason?.trim()) list.items.push(doc.createNode({ id, raison: reason.trim() }));
  if (list.items.length) doc.set('ignorer', list); else doc.delete('ignorer');
  const empty = isYamlMap(doc.contents) && !doc.contents.items.length;
  const output = empty ? (doc.commentBefore ?? '').replace(/^/gm, '#') : doc.toString({ lineWidth: 0 });
  writeFileSync(path, text.includes('\r\n') ? output.replace(/\r?\n/g, '\r\n') : output);
}

export function parseSeverity(value: unknown): Severity | undefined {
  return SEVERITIES.find((s) => s === value);
}
