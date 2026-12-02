import { useEffect, useState } from 'react';
import { listenForHandoff, type Incoming } from './handoff';
import { applyNames } from './names';
import { arrangeLandmarks } from './card/arrange';
import { CARD_MAP, landmarkBox, mapMargin } from './card/render';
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
  const { update } = api;
  const [page, setPage] = useState<Stage | null>(null);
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
            const r = applyNames(p, names);
            // New landmarks start with their box on the spot: place those beside the territory, keep the others where they are.
            const fresh = (l: { at: [number, number]; box: [number, number] }) => l.box[0] === l.at[0] && l.box[1] === l.at[1];
            let arranged = 0;
            const territories = r.project.territories.map((t) => {
              if (!t.landmarks?.some((l) => l.text.trim() && fresh(l))) return t;
              arranged++;
              return { ...t, landmarks: arrangeLandmarks(t.geometry, t.landmarks, landmarkBox, CARD_MAP.w, CARD_MAP.h, mapMargin(t), (l) => !fresh(l)).marks };
            });
            note = `${r.named} territories named, ${r.marks} landmarks added.${r.missing.length ? ` No territory numbered ${r.missing.slice(0, 10).join(', ')}.` : ''}${arranged ? ` New landmark boxes placed on ${arranged} card${arranged === 1 ? '' : 's'}; boxes you placed are unchanged.` : ''}`;
            return { ...r.project, territories };
          }, true);
          setPage('cards');
          setTimeout(() => alert(note), 0);
        },
        // My Maps links made on the owner's computer (owner home → Send map links to the generator), by number (undoable).
        (links) => {
          const by = new Map(links.map((l) => [l.number, l.mapUrl]));
          let set = 0;
          update((p) => ({ ...p, territories: p.territories.map((t) => (by.has(t.number) && t.mapUrl !== by.get(t.number) ? (set++, { ...t, mapUrl: by.get(t.number) }) : t)) }), true);
          setPage('links');
          setTimeout(() => alert(`${set} map link${set === 1 ? '' : 's'} added or changed; ${links.length - set} already matched.`), 0);
        },
      ) : undefined,
    [update, loaded],
  );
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
            <small>{p.settings.congregation ? `${p.settings.congregation} congregation` : 'New project'}</small>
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
              <button key={s.id} className={`step ${state}${s.id === current ? ' on' : ''}`} aria-current={s.id === current ? 'step' : undefined} onClick={() => setPage(s.id)}>
                <span className="step-dot">{state === 'done' ? <Icon name="check" size={14} /> : i + 1}</span>
                <span className="step-text">
                  {s.label}
                  <small>{state === 'done' ? 'Done' : s.hint}</small>
                </span>
              </button>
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
      </aside>
      <main className="body">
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
