import { styleText } from 'node:util';
import type { Finding, ScanResult, Severity } from './types.ts';
import { clean } from './mask.ts';

type Style = Parameters<typeof styleText>[0];
const COLOR: Record<Severity, Style> = { urgent: ['bold', 'red'], important: ['bold', 'yellow'], mineur: 'dim' };
const plural = (n: number, word: string): string => `${n} ${word.split(' ').map((w) => (n > 1 ? w + 's' : w)).join(' ')}`;

export function summary(findings: Finding[]): string {
  return (['urgent', 'important', 'mineur'] as const).map((s) => [findings.filter((f) => f.severity === s).length, s] as const).filter(([n]) => n).map(([n, s]) => plural(n, s)).join(', ');
}

export function renderText(result: ScanResult, details: boolean, color: boolean): string {
  const paint = (style: Style, text: string): string => (color ? styleText(style, text, { validateStream: false }) : text);
  const out: string[] = ['', `${paint('bold', clean(result.project))}  ${paint('dim', clean(result.root))}`, ''];
  for (const check of result.checks) {
    const found = check.count ? paint('red', plural(check.count, 'problème')) : '';
    const state = check.state === 'non-verifie' ? paint('yellow', `vérification incomplète : ${clean(check.reason ?? '')}`) + (found && `, ${found}`) : found || paint('green', 'rien trouvé');
    out.push(`  ${check.name.padEnd(20)}${state}`);
  }
  out.push(`  ${paint('dim', `${result.notCovered.join(', ')} : pas encore vérifiés par Aegis`)}`, '');

  for (const f of result.findings) {
    out.push(`${paint(COLOR[f.severity], f.severity.toUpperCase())}${' '.repeat(10 - f.severity.length)}${paint('bold', f.title)}`);
    out.push(`          ${f.file}:${f.line}${f.commit ? ` (ancien commit ${f.commit})` : ''}  ${paint('dim', `[${f.id}]`)}`);
    if (f.excerpt) out.push(`          ${paint('dim', f.excerpt)}`);
    const places = details ? f.also : f.also.slice(0, 2), more = f.also.length - places.length;
    if (f.also.length) out.push(`          Même valeur : ${places.map((p) => `${p.file}:${p.line}`).join(', ')}${more ? `, et ${plural(more, 'autre')}` : ''}`);
    if (details) out.push('', `          ${f.why}`, ...f.fix.map((step, i) => `          ${i + 1}. ${step}`));
    out.push('');
  }

  out.push(`Note ${paint('bold', result.grade)}${result.incomplete ? ' (provisoire)' : ''} : ${summary(result.findings) || 'aucun problème trouvé dans ce qui a été vérifié'}.`);
  const { files } = result;
  const extra = [files.binary && `${plural(files.binary, 'binaire')} sauté${files.binary > 1 ? 's' : ''}`, files.excluded && plural(files.excluded, 'exclu'), result.ignored.length && plural(result.ignored.length, 'problème ignoré')].filter(Boolean);
  out.push(paint('dim', [`${plural(files.scanned, 'fichier analysé')} en ${(result.durationMs / 1000).toFixed(1).replace('.', ',')} s`, ...extra].join(', ') + '.'));
  for (const path of [...files.tooLarge, ...files.unreadable]) out.push(paint('yellow', `Non lu : ${clean(path)}`));
  for (const warning of result.warnings) out.push(paint('yellow', `Attention : ${clean(warning)}`));
  if (result.findings.length && !details) out.push('', 'Pour savoir comment corriger : aegis scan --details');
  return out.join('\n') + '\n';
}
