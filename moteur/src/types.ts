export const SEVERITIES = ['urgent', 'important', 'mineur'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type CheckId = 'secrets' | 'donnees' | 'dependances' | 'code' | 'docker';
export type Category = 'Secret' | 'Donnée bancaire' | 'Donnée personnelle' | 'Dépendance' | 'Code' | 'Docker';

/** Résultat brut d'une vérification. `secrets` contient les valeurs en clair : il ne doit jamais sortir du moteur. */
export interface RawFinding {
  check: CheckId;
  rule: string;
  severity: Severity;
  category: Category;
  title: string;
  file: string;
  line: number;
  secrets: string[];
  /** Version masquée de la valeur principale. */
  masked: string;
  /** Renseigné quand le secret n'existe plus que dans l'historique Git. */
  commit?: string;
  /** Remplace la ligne de code dans l'identifiant, quand elle ne dit pas tout. */
  key?: string;
  why?: string;
  fix?: string[];
}

/** Problème présenté à l'utilisateur : aucune valeur sensible en clair. */
export interface Finding {
  id: string;
  check: CheckId;
  rule: string;
  severity: Severity;
  category: Category;
  title: string;
  file: string;
  line: number;
  excerpt: string;
  /** Autres endroits où se trouve exactement la même valeur. */
  also: { file: string; line: number }[];
  commit?: string;
  why: string;
  fix: string[];
  /** Raison donnée dans aegis.yaml, si le problème est ignoré. */
  ignoredBecause?: string;
  /** Identifiant inscrit dans aegis.yaml : il peut désigner un autre endroit où se trouve la même valeur. */
  ignoredAs?: string;
}

/** `non-concerne` : le projet ne contient rien de ce genre. `non-verifie` n'est jamais un succès : la vérification n'a pas pu se faire, ou pas entièrement. */
export type CheckState = 'rien-trouve' | 'problemes' | 'non-verifie' | 'non-concerne';

export interface CheckResult {
  id: CheckId;
  name: string;
  state: CheckState;
  count: number;
  reason?: string;
  /** Vrai si la vérification n'a pas pu tourner du tout, faux s'il ne manque qu'une partie. */
  failed?: boolean;
}

export interface ScanResult {
  version: 1;
  project: string;
  root: string;
  date: string;
  durationMs: number;
  files: { scanned: number; binary: number; tooLarge: string[]; unreadable: string[]; excluded: number };
  checks: CheckResult[];
  findings: Finding[];
  ignored: Finding[];
  grade: string;
  /** Vrai si au moins une vérification n'a pas pu être menée à bien. */
  incomplete: boolean;
  warnings: string[];
}

/** Erreur attendue, affichée telle quelle à l'utilisateur. */
export class AegisError extends Error {}
