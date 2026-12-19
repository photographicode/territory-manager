import { Fragment, useEffect, useRef, useState } from 'react';
import { listenForHandoff, type Incoming, type OpenedWorkspace } from './handoff';
import { applyIncomingNames } from './incomingNames';
import AutoPush, { markPushed } from './autoPush';
import { houseCounts, openWorkspace } from './workspaceOpen';
import { useTask } from './task';
import { useProject, type ProjectApi } from './store';
import type { Stage } from './types';
import { Icon, type IconName } from './icons';
import { blockedBy, completion, startPage, stepState, STEPS, type StepId } from './progress';
import StepFrame from './StepFrame';
import Dashboard from './pages/Dashboard';
import BoundaryStep from './pages/BoundaryStep';
import SplitStep from './pages/SplitStep';
import ReviewStep from './pages/ReviewStep';
import CardEditor from './pages/CardEditor';
import CardsStep from './pages/CardsStep';
import LinksStep from './pages/LinksStep';
import PosterStep from './pages/PosterStep';
import TerritoriesPage from './pages/TerritoriesPage';
import SettingsPage from './pages/SettingsPage';

const MANAGE: { id: Stage; label: string; icon: IconName }[] = [
  { id: 'territories', label: 'Territories', icon: 'territories' },
  { id: 'backup', label: 'Backup', icon: 'backup' },
];

export default function App() {
  const api = useProject();
  const { update, replace } = api;
  const task = useTask();
  const latest = useRef(api.project);
  latest.current = api.project;
  const [page, setPage] = useState<Stage | null>(null);
  // What a handoff from the territory site did. A banner, not alert(): a native dialog blocks the page and the house count behind it.
  const [notice, setNotice] = useState('');
  // Stale cards of a workspace opened without this device's project: redrawn only when the owner says so (default wording).
  const [held, setHeld] = useState<{ cards: string[]; pushed: string[] }>({ cards: [], pushed: [] });
  // A boundary file sent from the territory dashboard opens on the Boundary step.
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  // Say "ready" only once the saved project is loaded: names sent before that were dropped (update skips a null project).
  const loaded = api.project !== null;
  useEffect(
    () =>
      loaded ? listenForHandoff(
        (i) => {
          setIncoming(i);
          setPage('boundary');
        },
        // Names the congregation wrote on its naming link: localities and landmarks, by territory number (undoable).
        (names) => {
          let note = '';
          update((p) => {
            const r = applyIncomingNames(p, names);
            note = r.note;
            return r.project;
          }, true);
          setPage('cards');
          setNotice(note);
        },
        // My Maps links made on the owner's computer (owner home → Send map links to the generator), by number (undoable).
        (links) => {
          const by = new Map(links.map((l) => [l.number, l.mapUrl]));
          let set = 0;
          update((p) => ({ ...p, territories: p.territories.map((t) => (by.has(t.number) && t.mapUrl !== by.get(t.number) ? (set++, { ...t, mapUrl: by.get(t.number) }) : t)) }), true);
          setPage('links');
          setNotice(`${set} map link${set === 1 ? '' : 's'} added or changed; ${links.length - set} already matched.`);
        },
        // A workspace's cards (territory site → workspace → Edit in generator): its project replaces this one, which is kept.
        (w) => void open(w),
      ) : undefined,
    [update, loaded], // open() reads the latest project through a ref
  );
  async function open(w: OpenedWorkspace) {
    try {
      const r = await openWorkspace(latest.current!, w);
      // Before the project is shown, so the cards already in the workspace are not pushed back to it.
      await markPushed(r.project, r.pushed);
      replace(r.project);
      setPage('review');
      setNotice(r.note);
      setHeld({ cards: r.held, pushed: r.pushed });
      if (!r.project.territories.some((t) => !t.buildings)) return;
      const counts = await task.run(`Counting the houses of ${w.name}`, (report, signal) => houseCounts(r.project, report, signal), { cancellable: true });
      if (counts) update((p) => ({ ...p, territories: p.territories.map((t) => (counts[t.id] === undefined ? t : { ...t, buildings: counts[t.id] })) }));
    } catch (e) {
      setNotice(`The workspace could not be opened here: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!api.project) return <div className="loading">Loading…</div>;
  const p = api.project;
  const current: Stage = page ?? startPage(p);
  const props = { ...(api as ProjectApi), go: setPage };
  const done = Math.round(completion(p) * 100);
  const step = STEPS.find((s) => s.id === current)?.id as StepId | undefined;
  return (
    <div className="app">
      <aside className="side">
        <div className="side-brand">
          <span className="logo" aria-hidden="true">
            <Icon name="boundary" size={20} />
          </span>
          <div>
            <strong>Territory Studio</strong>
            <small>{!p.settings.congregation ? 'New project' : /congregation$/i.test(p.settings.congregation.trim()) ? p.settings.congregation : `${p.settings.congregation} congregation`}</small>
          </div>
        </div>
        <nav className="side-nav" aria-label="Pages">
          <button className={current === 'dashboard' ? 'on' : ''} aria-current={current === 'dashboard' ? 'page' : undefined} onClick={() => setPage('dashboard')}>
            <Icon name="dashboard" />
            <span>Dashboard</span>
          </button>
          <p className="side-label">
            Create <span>{done}%</span>
          </p>
          <div className="side-progress" role="progressbar" aria-label="Project progress" aria-valuenow={done} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${done}%` }} />
          </div>
          {STEPS.map((s, i) => {
            const state = blockedBy(s.id, p) ? 'blocked' : stepState(s.id, p);
            return (
              <Fragment key={s.id}>
              {STEPS[i - 1]?.stage !== s.stage && <p className="side-stage">{s.stage}</p>}
              <button className={`step ${state}${s.id === current ? ' on' : ''}`} aria-current={s.id === current ? 'step' : undefined} onClick={() => setPage(s.id)}>
                <span className="step-dot">{state === 'done' ? <Icon name="check" size={14} /> : i + 1}</span>
                <span className="step-text">
                  {s.label}
                  <small>{state === 'done' ? 'Done' : s.hint}</small>
                </span>
              </button>
              </Fragment>
            );
          })}
          <p className="side-label">Manage</p>
          {MANAGE.map((t) => (
            <button key={t.id} className={t.id === current ? 'on' : ''} aria-current={t.id === current ? 'page' : undefined} onClick={() => setPage(t.id)}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <AutoPush project={p} />
      </aside>
      <main className="body">
        {notice && (
          <div className="hint notice-bar" role="status">
            <span>{notice}</span>
            {held.cards.length > 0 && (
              <button
                className="btn primary"
                onClick={async () => {
                  const p = latest.current!;
                  await markPushed(p, held.pushed.filter((n) => !held.cards.includes(n)));
                  setHeld({ cards: [], pushed: [] });
                  setNotice(`Card${held.cards.length === 1 ? '' : 's'} ${held.cards.join(', ')} will be redrawn and sent in a few minutes.`);
                  replace({ ...p });
                }}
              >
                Redraw {held.cards.length} card{held.cards.length === 1 ? '' : 's'}
              </button>
            )}
            <button className="btn ghost" onClick={() => setNotice('')}>
              Close
            </button>
          </div>
        )}
        {current === 'dashboard' && <Dashboard {...props} />}
        {step && (
          <StepFrame key={step} step={step} project={p} go={setPage}>
            {step === 'boundary' && <BoundaryStep {...props} incoming={incoming} />}
            {step === 'split' && <SplitStep {...props} />}
            {step === 'review' && <ReviewStep {...props} />}
            {step === 'cards' && <CardEditor {...props} />}
            {step === 'links' && <LinksStep {...props} />}
            {step === 'print' && <CardsStep {...props} />}
            {step === 'poster' && <PosterStep {...props} />}
          </StepFrame>
        )}
        {current === 'territories' && <TerritoriesPage {...props} />}
        {current === 'backup' && <SettingsPage {...props} />}
      </main>
    </div>
  );
}

export type PageProps = ProjectApi & { go: (s: Stage) => void };
