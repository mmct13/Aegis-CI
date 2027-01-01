import type { Config } from './config.ts';
import type { SourceFile } from './files.ts';
import { maskSecret, maskTail } from './mask.ts';
import type { RawFinding } from './types.ts';
import { ibanLength, isCard, isIban } from './validators.ts';

/** Fichiers générés, pleins de longues suites de chiffres sans rapport avec des données personnelles. */
const GENERATED = /(?:^|\/)(?:package-lock\.json|composer\.lock|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|Cargo\.lock|pubspec\.lock|go\.sum)$|\.(?:svg|map|min\.js|min\.css)$/i;
const SETTINGS_FILE = /(?:^|\/)\.env[^/]*$|\.(?:ya?ml|ini|properties|conf|cfg|toml)$/i;
const ENV_FILE = /(?:^|\/)\.env(?:\.[\w-]+)*$/;
const ENV_TEMPLATE = /\.(?:example|exemple|sample|dist|template)$/i;

const KEY_NAMES = 'password|passwd|pwd|passphrase|mot_?de_?passe|mdp|secret|secret_?key|api_?key|access_?token|auth_?token|private_?key';
const ASSIGNMENT = new RegExp(`(?<![A-Za-z0-9_]|\\$\\{)([A-Za-z0-9_.-]{0,40}(?:${KEY_NAMES})(?:_(?:demo|tests?|dev|prod|admin|root|user|db|defaut|default|\\d{1,2}))?)["']?[ \\t]*(?:=>|:=|=|:)[ \\t]*(?:"([^"\\r\\n]{6,200})"|'([^'\\r\\n]{6,200})'|([^\\s"'\`,;(){}\\[\\]<>]{6,200}))`, 'gi');
/** ${MOT_DE_PASSE:-…} : la valeur sert si le réglage manque. La forme ${MOT_DE_PASSE:?message}, elle, est sûre. */
const FALLBACK = new RegExp(`\\$\\{\\w{0,40}(?:${KEY_NAMES}):?-([^}\\r\\n]{3,200})\\}`, 'gi');
const URL_LOGIN = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/"'<>]{1,100}:([^\s@/"'<>]{3,200})@(?!(?:[\w-]+\.)*example\.)([\w.-]*|\[[\da-f:]+\])/gi;
const CONNECTION = /\b(?:User Id|Uid|Server|Data Source|Initial Catalog)\s*=[^"'\r\n]{0,300}?\b(?:Password|Pwd)\s*=\s*([^;"'\s]{4,200})/gi;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ ){0,3}PRIVATE KEY(?: BLOCK)?-----(?=(?:\\[nr]|[\sA-Za-z0-9+/=:,."-]){40})/g;

const CARD = /(?<![\d.,])\d(?:[ -]?\d){12,18}(?![\d]|[.,]\d)/g;
const IBAN = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![a-z])/g;
const PHONE = /(?<![\w+])(?:\+|00)(?:225[ .-]?(?:01|05|07|21|25|27)(?:[ .-]?\d{2}){4}|(?:221|223|226|227|228)[ .-]?\d{2}(?:[ .-]?\d){6,7}|229[ .-]?(?:01[ .-]?)?\d{2}(?:[ .-]?\d{2}){3}|33[ .-]?[1-9](?:[ .-]?\d{2}){4})(?!\d)/g;
const EMAIL = /(?<![\w.+-])[A-Za-z0-9][\w.+-]{0,63}@((?:[A-Za-z0-9-]{1,63}\.){1,5}[A-Za-z]{2,18})\b/g;
const FAKE_EMAIL = /@(?:(?:[\w-]+\.)*example\.(?:com|org|net)|(?:[\w-]+\.)+(?:test|example|invalid|local|localhost)|(?:test|exemple)\.\w+)$|^(?:no-?reply|git)@/i;
/** À partir de ce nombre de coordonnées dans un même fichier, on a sans doute affaire à un vrai fichier de contacts. */
const MANY = 5;

/** Code rangé de côté, qui ne tourne en principe plus. */
export const ARCHIVE = /(?:^|\/)_?archives?\//i;
export const DEV_FILE = /(?:^|\/)(?:tests?|__tests__|spec|\.github\/workflows)\/|\.(?:dev|test|spec|local)\./i;
const LOCAL_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;
/** Un mot tout simple dans un test, ou pour une base locale, est une convention de développement, pas un vrai secret. */
const isThrowaway = (value: string, local: boolean): boolean => local && /^[a-z]{1,16}$/i.test(value);

/** Vrai si la valeur est un exemple, une variable ou un libellé, donc pas un mot de passe réel. */
export function isPlaceholder(value: string): boolean {
  return /\$\{|\{\{|^\$|^%|^<|^@|\s|\||^env\(|process\.env|^(?:your|votre|change|replace|remplace|example|exemple|placeholder|dummy|todo|null|none|true|false|undefined|required|nullable|string)/i.test(value)
    || /^(.)\1*$/.test(value)
    || /^(?:password|secret|motdepasse|mot_de_passe|hidden|redacted)$/i.test(value)
    || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value);
}

/** Constante comme ADMIN_PASSWORD = "…" : même un mot simple y est un mot de passe. FORGOT_PASSWORD, lui, nomme une action. */
const PASSWORD_CONSTANT = /^(?:(?:DB|ADMIN|ROOT|USER|DEFAULT|DEMO|TEST|POSTGRES|MYSQL)_)?(?:PASSWORD|PASSWD|PWD|PASSPHRASE|MOT_DE_PASSE|MDP)(?:_[A-Z]+)?$/;

function looksReal(value: string, key: string, inSettings: boolean, assigned: boolean): boolean {
  if (isPlaceholder(value)) return false;
  if (/^[\w$]+(?:(?:->|::|\.)[\w$]+)+$/.test(value) && !/\d/.test(value)) return false;
  if (/^(?:\.{0,2}\/|[A-Za-z]:\\|https?:\/\/)/.test(value)) return false;
  // Dans du code, « password » côtoie souvent un nom de champ : on exige un chiffre ou un symbole fort.
  if (/\d/.test(value) || /[^\p{L}\w.\-/ …]/u.test(value)) return true;
  if (assigned && PASSWORD_CONSTANT.test(key)) return true;
  return inSettings && /(?:password|passwd|pwd|passe|mdp)$/i.test(key);
}

export function scanFile(file: SourceFile, data: Config['data'], tracked: boolean | null): RawFinding[] {
  const { path, text } = file;
  const found: RawFinding[] = [];
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineAt = (offset: number): number => {
    let low = 0, high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= offset) low = mid; else high = mid - 1;
    }
    return low + 1;
  };
  const add = (finding: Omit<RawFinding, 'file' | 'line'>, offset: number): void => { found.push({ ...finding, file: path, line: lineAt(offset) }); };
  const secret = (rule: string, title: string, value: string, offset: number, severity: RawFinding['severity']): void =>
    add({ check: 'secrets', category: 'Secret', rule, title, severity, secrets: [value], masked: maskSecret(value) }, offset);

  const template = ENV_TEMPLATE.test(path), dev = DEV_FILE.test(path);
  if (ENV_FILE.test(path) && !template && /^[^#\s][^=\r\n]*=[ \t]*\S/m.test(text))
    add({ check: 'secrets', category: 'Secret', rule: 'fichier-env', severity: 'important', secrets: [], masked: '',
      title: tracked === true ? 'Le fichier de configuration privé .env est enregistré dans Git' : 'Le fichier .env n\'est pas protégé par .gitignore' }, 0);

  for (const m of text.matchAll(PRIVATE_KEY)) {
    const end = text.indexOf('-----END', m.index);
    secret('cle-privee', 'Une clé privée est enregistrée dans le projet', text.slice(m.index, end < 0 ? m.index + 200 : Math.min(end, m.index + 20_000)), m.index, 'urgent');
  }
  if (!GENERATED.test(path)) {
    const inSettings = SETTINGS_FILE.test(path);
    for (const m of text.matchAll(ASSIGNMENT)) {
      const quoted = m[2] ?? m[3], value = quoted ?? m[4]!;
      if ((quoted === undefined && !inSettings) || !looksReal(value, m[1]!, inSettings, /^[^"'=:]*=(?!>)/.test(m[0]))) continue;
      secret('mot-de-passe', 'Un mot de passe ou une clé est écrit en clair', value, m.index + m[0].lastIndexOf(value), isThrowaway(value, dev) || /_(?:demo|tests?)$/i.test(m[1]!) ? 'mineur' : 'important');
    }
    for (const m of text.matchAll(FALLBACK)) if (!isPlaceholder(m[1]!)) secret('mot-de-passe-par-defaut', 'Un mot de passe par défaut, connu de tous, est prévu', m[1]!, m.index, 'important');
    for (const [regex, title] of [[URL_LOGIN, 'Une adresse de connexion contient un mot de passe'], [CONNECTION, 'Une connexion à la base contient un mot de passe']] as const)
      for (const m of text.matchAll(regex)) if (!isPlaceholder(m[1]!)) secret('connexion', title, m[1]!, m.index + m[0].lastIndexOf(m[1]!), isThrowaway(m[1]!, dev || LOCAL_HOST.test(m[2] ?? '')) ? 'mineur' : 'important');

    if (data.cartes) for (const m of text.matchAll(CARD)) {
      if (isCard(m[0].replace(/[ -]/g, '')))
        add({ check: 'donnees', category: 'Donnée bancaire', rule: 'carte-bancaire', severity: 'urgent', title: 'Un numéro de carte bancaire est présent', secrets: [m[0]], masked: maskTail(m[0], 4) }, m.index);
    }
    if (data.iban) for (const m of text.matchAll(IBAN)) {
      // La suite peut déborder sur le mot suivant : on coupe à la longueur officielle du pays.
      const length = ibanLength(m[0].slice(0, 2));
      let end = 0, count = 0;
      while (length && end < m[0].length && count < length) if (m[0][end++] !== ' ') count++;
      const value = m[0].slice(0, end);
      if (/[A-Z0-9]/.test(m[0][end] ?? ' ') || !isIban(value.replaceAll(' ', ''))) continue;
      add({ check: 'donnees', category: 'Donnée bancaire', rule: 'iban', severity: 'important', title: 'Un IBAN valide est présent', secrets: [value], masked: value.slice(0, 2) + '•• ' + maskTail(value, 4) }, m.index);
    }
    const grouped = (matches: RegExpExecArray[], rule: string, min: number, title: (n: number) => string, mask: (v: string) => string): void => {
      const values = [...new Set(matches.map((m) => m[0]))];
      if (values.length < min) return;
      add({ check: 'donnees', category: 'Donnée personnelle', rule, severity: values.length >= MANY ? 'important' : 'mineur', title: title(values.length), secrets: values, masked: mask(values[0]!) }, matches[0]!.index);
    };
    if (data.telephones) grouped([...text.matchAll(PHONE)], 'telephone', 1, (n) => n > 1 ? `${n} numéros de téléphone sont présents` : 'Un numéro de téléphone est présent', (v) => maskTail(v, 2));
    if (data.emails) grouped([...text.matchAll(EMAIL)].filter((m) => !FAKE_EMAIL.test(m[0])), 'email', 3, (n) => `${n} adresses e-mail sont présentes`, (v) => '••••@' + v.split('@')[1]);
  }
  return found;
}
