const DOTS = '••••••••';
const KNOWN_PREFIX = /^(?:sk_live_|sk_test_|rk_live_|whsec_|gh[opsur]_|github_pat_|glpat-|xox[abps]-|AKIA|ASIA|AIza|SG\.|npm_|sk-ant-|sk-proj-|sk-)/;

/** Ne garde que le préfixe public d'un jeton connu, jamais une partie du secret. */
export function maskSecret(value: string): string {
  const begin = value.match(/-----BEGIN [A-Z0-9 ]+-----/);
  return begin ? begin[0] + DOTS : (value.match(KNOWN_PREFIX)?.[0] ?? '') + DOTS;
}
export const maskTail = (value: string, tail: number): string => '•••• ' + value.replace(/[\s.-]/g, '').slice(-tail);

/** Retire les caractères de contrôle : un fichier piégé ne doit pas pouvoir écrire n'importe quoi dans le terminal. */
export const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ');

const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----/;

/** Ligne de code affichable : toutes les valeurs sensibles du fichier y sont masquées, puis elle est raccourcie. */
export function excerpt(line: string, pairs: [value: string, masked: string][], masked: string): string {
  const pem = line.match(PEM);
  if (pem) return pem[0] + DOTS;
  let out = line;
  for (const [value, replacement] of pairs) out = out.replaceAll(value, () => replacement);
  out = clean(out).trim();
  if (out.length <= 160) return out;
  const at = Math.max(0, out.indexOf(masked) - 50);
  return (at ? '…' : '') + out.slice(at, at + 150) + (at + 150 < out.length ? '…' : '');
}
