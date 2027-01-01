import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Api, AppState, CheckId, DataKind, Finding, Picked, Settings, Severity, Step } from '../shared.ts';

const api = (window as unknown as { aegis: Api }).aegis;
type Project = AppState['projects'][number];
type Status = 'open' | 'ignored' | 'fixed';
type View =
  | { name: 'home' } | { name: 'guard' } | { name: 'settings' }
  | { name: 'add'; picked: Picked | null }
  | { name: 'scan'; project: string }
  | { name: 'list'; project: string; severity: Severity | 'all'; status: Status }
  | { name: 'issue'; project: string; finding: Finding; from: Extract<View, { name: 'list' }> };
type Go = (view: View) => void;

const SEVERITIES: Severity[] = ['urgent', 'important', 'mineur'];
const LABEL: Record<Severity, string> = { urgent: 'Urgent', important: 'Important', mineur: 'Mineur' };
const COLOR: Record<Severity, string> = { urgent: 'red', important: 'yel', mineur: 'mut' };
const CHECKS: { id: CheckId; name: string; text: string }[] = [
  { id: 'secrets', name: 'Secrets', text: 'Clés, jetons et mots de passe' },
  { id: 'donnees', name: 'Données sensibles', text: 'Cartes, IBAN, téléphones, e-mails' },
  { id: 'dependances', name: 'Dépendances', text: 'Bibliothèques avec une faille connue' },
  { id: 'code', name: 'Code', text: 'Erreurs de programmation dangereuses' },
  { id: 'docker', name: 'Docker', text: 'Configuration des conteneurs' },
];
const DATA: [DataKind, string][] = [['cartes', 'Cartes bancaires'], ['iban', 'IBAN, dont la zone UEMOA'], ['telephones', 'Numéros de téléphone avec indicatif'], ['emails', 'Listes d’adresses e-mail']];

const plural = (n: number, word: string): string => `${n} ${word.split(' ').map((w) => (n > 1 ? w + 's' : w)).join(' ')}`;
/** Apostrophes courbes dans les phrases du moteur, sans toucher aux exemples de code. */
const typo = (text: string): string => text.replace(/(\p{L})'(?=\p{L})/gu, '$1’');
const message = (e: unknown): string => String((e as Error).message).replace(/^Error invoking remote method '\w+': (?:Error: )?/, '');
const openList = (project = 'all'): Extract<View, { name: 'list' }> => ({ name: 'list', project, severity: 'all', status: 'open' });
const where = (f: Finding): string => `${f.file}, ligne ${f.line}${f.commit ? `, dans l’ancien commit ${f.commit}` : ''}`;
const toolsReady = (s: AppState): boolean => s.tools.every((t) => t.ready) && Boolean(s.listDate);

function days(iso: string): number {
  const start = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(new Date()) - start(new Date(iso))) / 86_400_000);
}
function when(iso: string): string {
  const n = days(iso);
  return n <= 0 ? `aujourd’hui à ${new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : n === 1 ? 'hier' : n < 31 ? `il y a ${n} jours` : `le ${new Date(iso).toLocaleDateString('fr-FR')}`;
}
function summary(findings: Finding[]): string {
  return SEVERITIES.map((s) => [findings.filter((f) => f.severity === s).length, s] as const).filter(([n]) => n).map(([n, s]) => plural(n, s)).join(', ');
}

export function App() {
  const [state, setState] = useState<AppState>();
  const [view, setView] = useState<View>({ name: 'home' });
  const [error, setError] = useState('');
  const main = useRef<HTMLElement>(null), first = useRef(true);
  useEffect(() => { api.onState(setState); void api.state().then(setState); }, []);

  const screen = view.name + ('project' in view && view.name !== 'list' ? view.project : '') + (view.name === 'issue' ? view.finding.id : '');
  useEffect(() => {
    main.current?.scrollTo(0, 0);
    // Au changement d'écran, le clavier et le lecteur d'écran repartent du titre.
    if (first.current) first.current = false; else main.current?.querySelector('h1')?.focus();
  }, [screen]);
  if (!state) return null;

  const go: Go = (next) => { setError(''); setView(next); };
  const act = (work: Promise<unknown>): void => { setError(''); work.catch((e) => setError(message(e))); };
  // L'écran change tout de suite ; l'application confirme ensuite avec son propre état.
  const saveSettings = (next: Partial<Settings>): void => {
    const settings = { ...state.settings, ...next };
    setState({ ...state, settings });
    act(api.saveSettings(settings));
  };
  const setHistory = (id: string, history: boolean): void => {
    setState({ ...state, projects: state.projects.map((p) => (p.id === id ? { ...p, history } : p)) });
    act(api.setHistory(id, history));
  };
  const count = state.projects.reduce((n, p) => n + (p.result?.findings.length ?? 0), 0);
  const project = 'project' in view ? state.projects.find((p) => p.id === view.project) : undefined;
  const tabs: [string, string, View, boolean][] = [
    ['Accueil', '', { name: 'home' }, view.name === 'home'],
    ['Problèmes', String(count), openList(), view.name === 'list' || view.name === 'issue'],
    ['Protection', '', { name: 'guard' }, view.name === 'guard'],
    ['Réglages', '', { name: 'settings' }, view.name === 'settings'],
  ];
  return (
    <div className={`app ${state.settings.theme === 'clair' ? 'light' : 'dark'}`}>
      <div className="side">
        <div className="brand">
          <svg width="30" height="34" viewBox="0 0 30 34" aria-hidden="true"><path d="M15 1 29 6v11c0 8-6 13-14 16C7 30 1 25 1 17V6z" fill="#ff8a33" /><path d="m8 17 5 5 9-10" fill="none" stroke="#17181a" strokeWidth="3.5" /></svg>aegis
        </div>
        <nav aria-label="Navigation principale">
          {tabs.map(([label, n, target, on]) => <button key={label} aria-current={on ? 'page' : undefined} onClick={() => go(target)}><span>{label}</span><span className="m mut">{n}</span></button>)}
        </nav>
        <button className="ghost" onClick={() => go({ name: 'add', picked: null })}>Ajouter un projet</button>
        <p>Tout reste sur ce PC. Aucun code n’est envoyé en ligne.</p>
      </div>
      <main ref={main}>
        {state.notice && <p className="alert break">{state.notice}</p>}
        {error && <p className="alert red" role="alert">{typo(error)}</p>}
        {view.name === 'home' && <Home state={state} go={go} act={act} />}
        {view.name === 'add' && <Add state={state} picked={view.picked} go={go} act={act} />}
        {view.name === 'scan' && project && <Scan project={project} step={state.jobs[project.id]} go={go} act={act} />}
        {view.name === 'list' && <List state={state} view={view} go={go} act={act} setHistory={setHistory} />}
        {view.name === 'issue' && project && <Issue key={view.finding.id} project={project} step={state.jobs[project.id]} known={view.finding} vsCode={state.hasVsCode} back={() => go(view.from)} />}
        {view.name === 'guard' && <Guard state={state} go={go} act={act} />}
        {view.name === 'settings' && <SettingsPage state={state} act={act} set={saveSettings} />}
      </main>
    </div>
  );
}

const Title = ({ children }: { children: ReactNode }) => <h1 tabIndex={-1}>{children}</h1>;

function Grade({ project }: { project: Project }) {
  const r = project.result;
  if (!r) return <span className="grade mut" aria-label="Pas encore de note">?</span>;
  const worst = r.findings.some((f) => f.severity === 'urgent') ? 'red' : r.findings.some((f) => f.severity === 'important') || r.incomplete ? 'yel' : 'ok';
  return <span className={`grade ${worst}${r.incomplete ? ' partial' : ''}`} role="img" aria-label={`Note ${r.grade}${r.incomplete ? ', provisoire' : ''}`}>{r.grade}</span>;
}

function status(project: Project, step?: Step): { title: string; note: string } {
  const r = project.result, found = r && summary(r.findings);
  const title = !r ? 'Pas encore analysé' : found || (r.incomplete ? 'Rien trouvé dans ce qui a été vérifié' : 'Aucun problème ouvert');
  const note = project.missing ? 'Dossier introuvable' : step ? (step === 'attente' ? 'En attente d’analyse' : 'Analyse en cours…') : project.error ? 'La dernière analyse a échoué' : !r ? '' : r.incomplete ? `Note provisoire, analysé ${when(r.date)}` : `Analysé ${when(r.date)}`;
  return { title, note };
}

function Tools({ state, act }: { state: AppState; act: (w: Promise<unknown>) => void }) {
  const { install } = state;
  if (install) return (
    <div className="stack" aria-live="polite">
      <p className="strong">{install.label}{install.total ? ` : ${Math.round(install.received / 1e6)} sur ${Math.round(install.total / 1e6)} Mo` : '…'}</p>
      <progress value={install.total ? install.received : undefined} max={install.total} style={{ width: '100%', accentColor: '#ff8a33' }} aria-label={install.label} />
      <div><button className="ghost" onClick={() => act(api.stopInstall())}>Arrêter</button></div>
    </div>
  );
  return (
    <div className="stack">
      {state.installError && <p className="red" role="alert">{typo(state.installError)}</p>}
      {!toolsReady(state) && <div><button className="primary" onClick={() => act(api.installTools())}>{state.installError ? 'Reprendre l’installation' : 'Installer les outils'}</button></div>}
    </div>
  );
}

function Home({ state, go, act }: { state: AppState; go: Go; act: (w: Promise<unknown>) => void }) {
  const { projects } = state;
  const all = projects.flatMap((p) => (p.result?.findings ?? []).map((f) => ({ p, f }))), urgent = all.filter(({ f }) => f.severity === 'urgent');
  const unsure = projects.filter((p) => !p.result || p.result.incomplete).length, shown = urgent.slice(0, 5);
  const ready = toolsReady(state);
  return <>
    {!ready && <section className="card pad"><h2>Les outils d’analyse ne sont pas encore installés</h2><p className="prose">Sans eux, seules les données sensibles et une partie de Docker sont vérifiées. Il y a environ 265 Mo à télécharger, et 2,3 Go à prévoir sur le disque. Tu peux arrêter et reprendre quand tu veux.</p><Tools state={state} act={act} /></section>}
    {!projects.length ? (
      <section className="hero"><div className="pad"><Title>Ajoute ton premier projet</Title><p>Choisis un dossier. Aegis te dira ce qu’il faut corriger en premier, et comment.</p><div style={{ marginTop: 12 }}><button className="primary" onClick={() => go({ name: 'add', picked: null })}>Ajouter un projet</button></div></div></section>
    ) : (
      <section className={`hero${urgent.length ? '' : ' calm'}`}>
        <div className="pad">
          <Title>{urgent.length ? `${plural(urgent.length, 'problème')} à corriger en premier` : 'Aucune urgence trouvée'}</Title>
          <p>{urgent.length ? 'Le reste peut attendre.' : all.length ? `Il reste ${all.length > 1 ? `${all.length} problèmes moins graves` : '1 problème moins grave'} à regarder.` : 'Aucun problème ouvert dans ce qui a été vérifié.'}{unsure > 0 && ` ${unsure > 1 ? `${unsure} projets ne sont pas entièrement vérifiés` : 'Un projet n’est pas entièrement vérifié'}.`}</p>
        </div>
        {shown.map(({ p, f }) => (
          <button key={p.id + f.id} className="line" onClick={() => go({ name: 'issue', project: p.id, finding: f, from: openList() })}>
            <span className="grow">{typo(f.title)}</span><span className="m">{p.name}</span><u>Corriger</u>
          </button>
        ))}
        {urgent.length > shown.length && <button className="line" onClick={() => go({ ...openList(), severity: 'urgent' })}><span className="grow">Voir les {urgent.length} urgences</span></button>}
      </section>
    )}
    {projects.length > 0 && <section className="stack" style={{ gap: 16 }}>
      <div className="row between"><h2>Mes projets</h2>{projects.length > 1 && <button className="ghost" onClick={() => act(Promise.all(projects.filter((p) => !p.missing).map((p) => api.scan(p.id))))}>Tout analyser</button>}</div>
      <div className="grid">{projects.map((p) => {
        const step = state.jobs[p.id], { title, note } = status(p, step);
        return (
          <article key={p.id} className="card project">
            <div className="row" style={{ gap: 16, flexWrap: 'nowrap' }}><Grade project={p} /><div style={{ flex: 1 }}><h3 className="m break" style={{ fontSize: 17 }}>{p.name}</h3><p className="mut small">{p.tech.join(', ')}</p></div></div>
            <div><p className="strong">{title}</p><p className={`small ${p.missing || p.error ? 'yel' : 'mut'}`}>{note}</p></div>
            <div className="row" style={{ gap: 8 }}>
              <button className="ghost" aria-label={`Voir ${p.name}`} onClick={() => go(openList(p.id))}>Voir</button>
              {step ? <button className="ghost" onClick={() => go({ name: 'scan', project: p.id })}>Suivre</button>
                : <button className="ghost" aria-label={`Analyser ${p.name}`} disabled={p.missing} onClick={() => { act(api.scan(p.id)); go({ name: 'scan', project: p.id }); }}>Analyser</button>}
            </div>
          </article>
        );
      })}</div>
    </section>}
  </>;
}

function Add({ state, picked, go, act }: { state: AppState; picked: Picked | null; go: Go; act: (w: Promise<unknown>) => void }) {
  const [history, setHistory] = useState(true), [guard, setGuard] = useState(true);
  const pick = (): void => act(api.pickFolder().then((p) => { if (p) go({ name: 'add', picked: p }); }));
  return <>
    <Title>Ajouter un projet</Title>
    <section className="card pad" style={{ maxWidth: 720 }}>
      <div className="stack">
        <h2>Dossier du projet</h2>
        {picked ? <p className="m break">{picked.root}</p> : <p className="mut">Choisis le dossier principal, celui qui contient tout le projet. Ton code ne sera pas modifié.</p>}
        <div><button className={picked ? 'ghost' : 'primary'} onClick={pick}>{picked ? 'Choisir un autre dossier' : 'Choisir un dossier'}</button></div>
      </div>
      {picked && <>
        <div className="stack"><h2>Ce qu’Aegis reconnaît</h2><p>{picked.tech.length ? `${picked.tech.join(', ')}.` : 'Aucune technologie connue à la racine.'} Les vérifications adaptées sont choisies automatiquement.</p></div>
        {picked.known ? <p className="yel">Ce projet est déjà dans ta liste. Il sera simplement analysé à nouveau.</p>
          : picked.isGit && <div><label className="check"><input type="checkbox" checked={guard} onChange={(e) => setGuard(e.target.checked)} /><span>Bloquer les commits dangereux dans ce projet</span></label><label className="check"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /><span>Chercher aussi les mots de passe oubliés dans les anciens commits</span></label></div>}
        {!toolsReady(state) && <p className="yel">Les outils ne sont pas tous installés : l’analyse sera incomplète.</p>}
        <div className="row"><button className="primary" onClick={() => act(api.addPicked(picked.isGit && history, !picked.known && guard).then((id) => go({ name: 'scan', project: id })))}>{picked.known ? 'Analyser' : 'Ajouter et analyser'}</button><button className="ghost" onClick={() => go({ name: 'home' })}>Annuler</button></div>
      </>}
    </section>
  </>;
}

function checkState(project: Project, id: CheckId): { text: string; color: string } {
  const c = project.result?.checks.find((x) => x.id === id);
  if (!c) return { text: 'Pas encore vérifié', color: 'mut' };
  const found = plural(c.count, 'problème');
  if (c.state === 'non-verifie') return { text: c.count ? `${found}, incomplet` : 'Incomplet', color: 'yel' };
  return c.state === 'problemes' ? { text: found, color: 'red' } : c.state === 'non-concerne' ? { text: 'Non concerné', color: 'mut' } : { text: 'Rien trouvé', color: 'ok' };
}

function Scan({ project, step, go, act }: { project: Project; step?: Step; go: Go; act: (w: Promise<unknown>) => void }) {
  const current = step === 'attente' || step === 'fichiers' ? -1 : CHECKS.findIndex((c) => c.id === step);
  const failed = !step && (project.error || !project.result);
  return <>
    <div className="stack" aria-live="polite"><Title>{step === 'attente' ? 'Analyse en attente' : step ? 'Analyse en cours' : failed ? 'Analyse non terminée' : 'Analyse terminée'}</Title><p className="m mut">{project.name}</p></div>
    {failed ? <p className="alert">{project.error ? typo(project.error) : 'L’analyse a été arrêtée. Aucun résultat n’a été enregistré.'}</p> : (
      <section className="card list" style={{ maxWidth: 820 }}>
        <div className="bar"><div style={{ width: `${step ? Math.max(0, current) / CHECKS.length * 100 : 100}%` }} /></div>
        <div style={{ padding: '8px 28px 12px' }}>{CHECKS.map((c, i) => {
          const s = !step ? checkState(project, c.id) : i < current ? { text: 'Terminé', color: 'mut' } : i === current ? { text: 'En cours…', color: 'acc' } : { text: 'En attente', color: 'mut' };
          return <div key={c.id} className="step"><div className="grow"><p className="strong">{c.name}</p><p className="mut small">{c.text}</p></div><span className={`strong ${s.color}`}>{s.text}</span></div>;
        })}</div>
      </section>
    )}
    <div className="row">
      {step ? <><button className="ghost" onClick={() => { act(api.stopScan(project.id)); go({ name: 'home' }); }}>Arrêter l’analyse</button><button className="ghost" onClick={() => go({ name: 'home' })}>Continuer en arrière-plan</button></>
        : <>{project.result && !project.error && <button className="primary" onClick={() => go(openList(project.id))}>Voir le résultat</button>}{failed && <button className="primary" onClick={() => act(api.scan(project.id))}>Relancer</button>}<button className="ghost" onClick={() => go({ name: 'home' })}>Accueil</button></>}
    </div>
  </>;
}

function List({ state, view, go, act, setHistory }: { state: AppState; view: Extract<View, { name: 'list' }>; go: Go; act: (w: Promise<unknown>) => void; setHistory: (id: string, on: boolean) => void }) {
  const [removing, setRemoving] = useState('');
  const project = state.projects.find((p) => p.id === view.project);
  const chosen = project ? [project] : state.projects;
  const pick = (p: Project, s: Status): Finding[] => (s === 'fixed' ? p.fixed : s === 'ignored' ? p.result?.ignored : p.result?.findings) ?? [];
  const rows = chosen.flatMap((p) => pick(p, view.status).map((f) => ({ p, f })))
    .filter(({ f }) => view.severity === 'all' || f.severity === view.severity)
    .sort((a, b) => SEVERITIES.indexOf(a.f.severity) - SEVERITIES.indexOf(b.f.severity));
  const choice = (label: string, on: boolean, next: Partial<typeof view>) => <button key={label} className="choice" aria-pressed={on} onClick={() => go({ ...view, ...next })}>{label}</button>;
  const unfinished = chosen.filter((p) => !p.result || p.result.incomplete).length;
  return <>
    <div className="row between">
      <Title>Problèmes</Title>
      <div className="row"><label htmlFor="project">Projet</label><select id="project" className="field" value={project ? project.id : 'all'} onChange={(e) => go({ ...view, project: e.target.value })}><option value="all">Tous les projets</option>{state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    </div>
    {project && <ProjectPanel project={project} step={state.jobs[project.id]} go={go} act={act} setHistory={setHistory} removing={removing === project.id} setRemoving={(on) => setRemoving(on ? project.id : '')} />}
    <section className="card list">
      <div className="row" style={{ padding: '16px 20px', gap: '8px 24px' }}>
        <div className="row" role="group" aria-label="État" style={{ gap: 8 }}>{([['open', 'À traiter'], ['ignored', 'Ignorés'], ['fixed', 'Corrigés']] as const).map(([s, label]) => choice(label, view.status === s, { status: s }))}</div>
        <div className="row" role="group" aria-label="Gravité" style={{ gap: 8 }}>{choice('Toutes gravités', view.severity === 'all', { severity: 'all' })}{SEVERITIES.map((s) => choice(LABEL[s], view.severity === s, { severity: s }))}</div>
      </div>
      {rows.map(({ p, f }) => (
        <button key={p.id + f.id} onClick={() => go({ name: 'issue', project: p.id, finding: f, from: view })}>
          <span className={`sev ${COLOR[f.severity]}`}>{LABEL[f.severity]}</span>
          <span className="grow stack" style={{ gap: 2 }}><span className="strong">{typo(f.title)}</span><span className="m mut break">{project ? '' : `${p.name} / `}{where(f)}</span></span>
          <span className="type">{f.category}</span>
        </button>
      ))}
      {!rows.length && <p style={{ padding: '32px 20px', borderTop: '1px solid var(--line)' }}>
        {view.severity !== 'all' ? 'Aucun problème ne correspond à ces filtres.' : view.status === 'fixed' ? 'Rien de corrigé pour l’instant. Les problèmes qui disparaissent d’une analyse à l’autre apparaîtront ici.' : view.status === 'ignored' ? 'Aucun problème ignoré.'
          : !state.projects.length ? 'Ajoute un projet pour commencer.' : unfinished ? 'Aucun problème trouvé dans ce qui a été vérifié. Une partie ne l’a pas encore été.' : 'Aucun problème trouvé.'}
      </p>}
    </section>
  </>;
}

function ProjectPanel({ project, step, go, act, setHistory, removing, setRemoving }: { project: Project; step?: Step; go: Go; act: (w: Promise<unknown>) => void; setHistory: (id: string, on: boolean) => void; removing: boolean; setRemoving: (on: boolean) => void }) {
  const r = project.result, { title, note } = status(project, step);
  const reasons = r?.checks.filter((c) => c.reason) ?? [], unread = [...r?.files.tooLarge ?? [], ...r?.files.unreadable ?? []];
  return (
    <section className="card pad">
      <div className="row" style={{ gap: 20 }}>
        <Grade project={project} />
        <dl className="checks">{CHECKS.map((c) => { const s = checkState(project, c.id); return <div key={c.id}><dt>{c.name}</dt><dd className={s.color}>{s.text}</dd></div>; })}</dl>
        {step ? <button className="ghost" onClick={() => go({ name: 'scan', project: project.id })}>Suivre l’analyse</button> : <button className="ghost" disabled={project.missing} onClick={() => { act(api.scan(project.id)); go({ name: 'scan', project: project.id }); }}>Analyser</button>}
      </div>
      <div><p className="m mut break">{project.root}</p><p className="small"><span className="strong">{title}.</span> <span className={project.missing || project.error ? 'yel' : 'mut'}>{note}{note && !note.endsWith('…') ? '.' : ''}{project.error ? ` ${typo(project.error)}` : ''}</span></p></div>
      {reasons.length > 0 && <div className="stack"><p className="strong yel">Ce qui n’a pas été entièrement vérifié</p><ul className="notes">{reasons.map((c) => <li key={c.id} className="break"><span className="strong">{c.name}</span> : {typo(c.reason!)}</li>)}{unread.length > 0 && <li className="break">Fichiers non lus : {unread.slice(0, 5).join(', ')}{unread.length > 5 ? '…' : ''}</li>}</ul></div>}
      {r && r.warnings.length > 0 && <details><summary className="small">À savoir sur cette analyse ({r.warnings.length})</summary><ul className="notes small" style={{ marginTop: 10 }}>{r.warnings.map((w) => <li key={w}>{typo(w)}</li>)}</ul></details>}
      <div className="row between">
        {project.isGit ? <label className="check"><input type="checkbox" checked={project.history} onChange={(e) => setHistory(project.id, e.target.checked)} /><span>Chercher aussi dans les anciens commits</span></label> : <span />}
        {removing ? <div className="row"><span>Retirer {project.name} d’Aegis ? Ton dossier ne sera pas touché.</span><button className="ghost" onClick={() => { act(api.removeProject(project.id)); go({ name: 'home' }); }}>Retirer</button><button className="ghost" onClick={() => setRemoving(false)}>Garder</button></div>
          : <button className="ghost" onClick={() => setRemoving(true)}>Retirer de la liste</button>}
      </div>
    </section>
  );
}

function Issue({ project, step, known, vsCode, back }: { project: Project; step?: Step; known: Finding; vsCode: boolean; back: () => void }) {
  const [ignoring, setIgnoring] = useState(false), [reason, setReason] = useState(''), [text, setText] = useState(''), [since, setSince] = useState<string>();
  const open = project.result?.findings.find((f) => f.id === known.id), ignored = project.result?.ignored.find((f) => f.id === known.id), fixed = project.fixed.find((f) => f.id === known.id);
  const f = open ?? ignored ?? fixed ?? known, checked = since !== undefined && !step && (project.result?.date !== since || project.error);
  const act = (work: Promise<unknown>, done = ''): void => { setText(''); work.then(() => { setText(done); setIgnoring(false); setReason(''); }, (e) => setText(typo(message(e)))); };
  const verdict = step ? (step === 'attente' ? 'Vérification en attente…' : 'Vérification en cours…') : !checked ? text : project.error ? typo(project.error) : open ? 'Aegis trouve toujours ce problème.' : '';
  return <>
    <button className="ghost" style={{ alignSelf: 'flex-start' }} onClick={back}>Retour aux problèmes</button>
    <div className="stack" style={{ gap: 10 }}><p className={`strong ${COLOR[f.severity]}`}>{LABEL[f.severity]}, {f.category.toLowerCase()}</p><Title>{typo(f.title)}</Title><p className="m mut break">{project.name} / {where(f)}</p></div>
    <div className="columns">
      <div>
        {f.excerpt && <section className="card" style={{ overflow: 'hidden' }}><div className="m code" tabIndex={0} role="region" aria-label="Ligne concernée"><span className="mut">{f.line}</span><span>{f.excerpt}</span></div></section>}
        {f.also.length > 0 && <section className="stack"><h2>La même valeur se trouve aussi ici</h2><ul className="notes m break">{f.also.map((p) => <li key={p.file + p.line}>{p.file}, ligne {p.line}</li>)}</ul></section>}
        <section className="stack"><h2>Pourquoi c’est dangereux</h2><p className="prose">{typo(f.why)}</p></section>
      </div>
      <section className="card pad">
        <h2>Comment corriger</h2>
        <ol>{f.fix.map((x) => <li key={x} className="break">{typo(x)}</li>)}</ol>
        {(open || ignored) && !f.commit && <button className="primary" disabled={project.missing} onClick={() => act(api.openFile(project.id, f.id))}>{vsCode ? 'Ouvrir dans VS Code' : 'Montrer le fichier'}</button>}
        {open && <>
          <button className="ghost" disabled={Boolean(step) || project.missing} onClick={() => { setSince(project.result?.date ?? ''); act(api.scan(project.id)); }}>J’ai corrigé, revérifier</button>
          <button className="ghost" disabled={project.missing} aria-expanded={ignoring} onClick={() => setIgnoring(!ignoring)}>Ignorer ce problème</button>
          {ignoring && <form className="stack" onSubmit={(e) => { e.preventDefault(); act(api.ignore(project.id, f.id, reason)); }}>
            <label htmlFor="why" className="strong">Pourquoi l’ignorer ?</label><input id="why" className="field" autoFocus value={reason} onChange={(e) => { setReason(e.target.value); setText(''); }} placeholder="Exemple : donnée de test" aria-describedby="why-help" />
            <p id="why-help" className="mut small">La raison sera écrite dans le fichier aegis.yaml de ton projet.</p><button className="ghost">Confirmer</button>
          </form>}
        </>}
        {!open && ignored && <><p className="strong ok">Ignoré : {ignored.ignoredBecause}</p><button className="ghost" disabled={project.missing} onClick={() => act(api.reopen(project.id, f.id))}>Rouvrir</button></>}
        {!open && !ignored && (fixed ? <p className="strong ok">Corrigé. Aegis ne trouve plus ce problème.</p> : <p className="strong yel">Ce problème n’apparaît plus, mais la dernière analyse n’est pas comparable à la précédente. Aegis ne peut pas confirmer qu’il est corrigé.</p>)}
        <p aria-live="polite" className="small mut">{verdict}</p>
      </section>
    </div>
  </>;
}

const LEVEL: Record<Severity, string> = { urgent: 'Seuls les problèmes urgents arrêtent un commit.', important: 'Les problèmes urgents et importants arrêtent un commit.', mineur: 'Tout problème arrête un commit.' };

function Guard({ state, go, act }: { state: AppState; go: Go; act: (w: Promise<unknown>) => void }) {
  return <>
    <div className="stack"><Title>Protection</Title><p className="prose mut">Aegis peut vérifier ton code au moment du commit, puis une seconde fois sur GitHub. Seuls les problèmes que tu viens d’ajouter bloquent un commit.</p></div>
    {!state.projects.length ? <section className="card pad"><p>Ajoute un projet pour le protéger.</p><div><button className="primary" onClick={() => go({ name: 'add', picked: null })}>Choisir un projet</button></div></section> : (
      <section className="card list">{state.projects.map((p) => {
        const on = p.guard === 'active', can = on || p.guard === 'inactive';
        const guardText = p.missing ? 'Dossier introuvable' : p.guard === 'sans-git' ? 'Pas de dépôt Git' : p.guard === 'autre' ? 'Géré par un autre outil' : on ? 'Commits dangereux bloqués' : 'Commits non vérifiés';
        return <div key={p.id} className="guard">
          <span className="m break" style={{ flex: '1 1 180px', fontWeight: 700, fontSize: 16 }}>{p.name}</span>
          <button className="switch" role="switch" aria-checked={on} aria-label={`Bloquer les commits dangereux de ${p.name}`} disabled={!can || p.missing} onClick={() => act(api.setGuard(p.id, !on))}><span aria-hidden="true"><i /></span><span>{guardText}</span></button>
          <div style={{ flex: '0 1 230px' }}>{p.missing || p.guard === 'sans-git' ? null : p.github === 'sans-github' ? <span className="mut small">Pas relié à GitHub</span> : p.github === 'autre' ? <span className="mut small">aegis.yml existe déjà</span>
            : p.github === 'pret' ? <div className="stack" style={{ gap: 4 }}><span className="strong ok">Contrôle GitHub prêt</span><button className="ghost" aria-label={`Retirer le contrôle GitHub de ${p.name}`} onClick={() => act(api.setGithub(p.id, false))}>Retirer</button></div>
              : <button className="ghost" style={{ width: '100%' }} disabled={!state.canUseGithub} aria-label={`${p.github === 'ancien' ? 'Mettre à jour' : 'Ajouter'} le contrôle GitHub de ${p.name}`} onClick={() => act(api.setGithub(p.id, true))}>{p.github === 'ancien' ? 'Mettre à jour GitHub' : 'Ajouter à GitHub'}</button>}</div>
          {p.guard === 'autre' && <p className="small mut" style={{ flex: '1 1 100%' }}>Ce projet lance déjà ses propres vérifications, par exemple avec husky. Ajoute-lui la commande <code className="m">node ~/.aegis/garde/app/aegis.mjs garde</code>, après avoir protégé au moins un autre projet.</p>}
        </div>;
      })}</section>
    )}
    {!state.canUseGithub ? <p className="alert">Le contrôle GitHub sera disponible quand cette version d’Aegis sera en ligne. GitHub doit pouvoir la télécharger.</p>
      : <p className="prose small mut">« Ajouter à GitHub » crée le fichier .github/workflows/aegis.yml dans le projet. Il prend effet quand tu l’enregistres et que tu l’envoies. Le contrôle regarde alors tout le projet, pas seulement les nouveautés.</p>}
    <section className="stack" style={{ gap: 12 }}>
      <h2>Ce que tu verras si un commit est bloqué</h2>
      <pre className="m terminal" tabIndex={0}>{'> git commit -m "ajout du paiement"\n\n'}<b>Commit bloqué : 1 problème</b>{'\n\nUne clé de paiement Stripe est écrite en clair\n  config/paiement.php, ligne 14  (\'cle\' => \'sk_live_••••••••\')\n  Désactive cet accès chez le service concerné et crée-en un nouveau.'}</pre>
    </section>
  </>;
}

function SettingsPage({ state, act, set }: { state: AppState; act: (w: Promise<unknown>) => void; set: (next: Partial<Settings>) => void }) {
  const { settings } = state;
  const age = state.listDate ? days(state.listDate) : 0;
  return <>
    <Title>Réglages</Title>
    <div className="grid wide">
      <div className="stack" style={{ gap: 24 }}>
      <section className="card pad"><h2>Apparence</h2><div className="row" role="group" aria-label="Apparence" style={{ gap: 8 }}>{([['sombre', 'Sombre'], ['clair', 'Clair']] as const).map(([id, label]) => <button key={id} className="choice" style={{ flex: 1 }} aria-pressed={settings.theme === id} onClick={() => set({ theme: id })}>{label}</button>)}</div>
        <h2>Bloquer un commit dès</h2>
        <div className="row" role="group" aria-label="Bloquer un commit dès" style={{ gap: 8 }}>{SEVERITIES.map((s) => <button key={s} className="choice" style={{ flex: '1 1 110px' }} aria-pressed={settings.level === s} onClick={() => set({ level: s })}>{LABEL[s]}</button>)}</div>
        <p className="mut small">{LEVEL[settings.level]} Un projet peut choisir son propre niveau avec « seuil » dans aegis.yaml.</p></section>
      <section className="card pad">
        <h2>Outils d’analyse</h2>
        {state.tools.map((t) => <div key={t.name} className="row between" style={{ gap: '4px 16px' }}><span><strong>{t.label}</strong> {t.version} : {t.role}</span><span className={`strong ${t.ready ? 'ok' : 'yel'}`}>{t.ready ? 'Prêt' : 'Absent'}</span></div>)}
        <div className="row between" style={{ gap: '4px 16px' }}><span><strong>Liste des failles</strong> : dépendances</span><span className={`strong ${!state.listDate || age > 7 ? 'yel' : 'ok'}`}>{state.listDate ? `Du ${new Date(state.listDate).toLocaleDateString('fr-FR')}` : 'Absente'}</span></div>
        <Tools state={state} act={act} />
        {!state.install && state.listDate && <div className="stack"><div><button className="ghost" onClick={() => act(api.refreshList())}>Mettre à jour la liste des failles</button></div><p className="mut small">Environ 160 Mo. Une fois par semaine suffit.</p></div>}
      </section>
      </div>
      <section className="card pad" style={{ gap: 6 }}>
        <h2>Données à surveiller</h2>
        {DATA.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={!settings.without.includes(id)} onChange={(e) => set({ without: e.target.checked ? settings.without.filter((k) => k !== id) : [...settings.without, id] })} /><span>{label}</span></label>)}
        <p className="mut small">Compte à partir de la prochaine analyse. Les clés et les mots de passe sont toujours cherchés.</p>
      </section>
    </div>
  </>;
}
