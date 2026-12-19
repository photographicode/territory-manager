// Auto-push: once the project has been saved into a workspace (Print → Send all → Save), the territory manager hands
// back that workspace's push key. From then on, while the generator is open, every card whose content changed is
// redrawn and saved into that workspace a few minutes after the last edit; nothing has to be sent by hand.
// The key can only add or update territory cards there (name, map link, card image, outline, landmarks), never notes or
// history. The landmarks let the owner's map runner rebuild the card's Google My Maps map with the same link.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, set } from 'idb-keyval';
import type { Project, Settings, Territory } from './types';
import { renderCard } from './card/render';
import { cardImages, outline } from './sync';
import { KEY, SUPABASE } from './namesFetch';

const PUSHED = 'territory-manager:pushed';
// Raise to push every card once more (v2: the landmarks are pushed too, for the My Maps maps).
const PUSH_VERSION = 2;
export const PUSH_DELAY_MS = 5 * 60_000;
type Pushed = { key: string; fps: Record<string, string> };

/** What a card shows: when this changes, the card must be redrawn and pushed. Tokens and keys do not change a card. */
export function fingerprint(t: Territory, s: Settings): string {
  const { pushKey: _p, namingToken: _n, requestId: _r, workspaceId: _w, ...card } = s;
  const text = JSON.stringify([PUSH_VERSION, t.number, t.locality, t.geometry, t.landmarks ?? [], t.mapUrl ?? '', card]);
  let h = 0x811c9dc5; // FNV-1a: a short, stable fingerprint, not a security hash
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36) + text.length.toString(36);
}
/** Territories whose card differs from what was last pushed with this key. */
export const changed = (p: Project, pushed: Pushed | undefined) =>
  p.territories.filter((t) => !pushed || pushed.key !== p.settings.pushKey || pushed.fps[t.number] !== fingerprint(t, p.settings));

/** Numbers pushed before that the project no longer has: those cards leave the workspace. */
export const goneNumbers = (p: Project, fps: Record<string, string>) => Object.keys(fps).filter((n) => !p.territories.some((t) => t.number === n));

/** Cards already in the workspace as they are here (a workspace just opened in the generator): record them as pushed. */
export const markPushed = (p: Project, numbers: string[]) =>
  set(PUSHED, { key: p.settings.pushKey, fps: Object.fromEntries(p.territories.filter((t) => numbers.includes(t.number)).map((t) => [t.number, fingerprint(t, p.settings)])) });

/** Right after a full save from the generator every card is already in the workspace: record them as pushed. */
export const markAllPushed = (p: Project, key: string) => set(PUSHED, { key, fps: Object.fromEntries(p.territories.map((t) => [t.number, fingerprint(t, { ...p.settings, pushKey: key })])) });

async function rpc(name: string, body: object) {
  const r = await fetch(`${SUPABASE}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error((JSON.parse(text || '{}') as { message?: string }).message || `The territory site did not answer (${r.status}).`);
  return text ? (JSON.parse(text) as unknown) : null;
}

/** Shown in the side bar while a push key is set: where cards go, how many wait, and Push now. */
export default function AutoPush({ project }: { project: Project }) {
  const key = project.settings.pushKey;
  const [workspace, setWorkspace] = useState('');
  const [waiting, setWaiting] = useState(0);
  const [note, setNote] = useState('');
  const [stopped, setStopped] = useState('');
  const [gone, setGone] = useState<string[]>([]);
  const busy = useRef(false);
  const latest = useRef(project);
  latest.current = project;

  useEffect(() => {
    if (!key) return;
    // Opening a workspace replaces the key at once: the old key's answer (no longer valid) must not stop the new one.
    let live = true;
    setStopped('');
    rpc('tm_push_workspace', { p_key: key }).then((n) => live && setWorkspace(String(n)), (e: Error) => live && setStopped(e.message));
    return () => {
      live = false;
    };
  }, [key]);

  const push = useCallback(async () => {
    const p = latest.current;
    if (busy.current || !p.settings.pushKey) return;
    busy.current = true;
    try {
      const pushed = await get<Pushed>(PUSHED);
      const todo = changed(p, pushed);
      const fps = pushed?.key === p.settings.pushKey ? { ...pushed.fps } : {};
      for (const [i, t] of todo.entries()) {
        setNote(`Pushing card ${i + 1} of ${todo.length}: territory ${t.number}…`);
        const o = outline(t, p.settings);
        const geometry = typeof t.geometry === 'string' ? (JSON.parse(t.geometry) as unknown) : t.geometry;
        await rpc('tm_push_territory', { p_key: p.settings.pushKey, p_number: o.number, p_name: o.name, p_map_url: o.mapUrl, ...prefixed(cardImages(await renderCard(t, p.settings))), p_boundary: geometry });
        await rpc('tm_push_points', { p_key: p.settings.pushKey, p_number: o.number, p_points: o.landmarks ?? [] });
        fps[t.number] = fingerprint(t, p.settings);
        await set(PUSHED, { key: p.settings.pushKey, fps });
      }
      setWaiting(0);
      setNote(todo.length ? `${todo.length} card${todo.length === 1 ? '' : 's'} pushed at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : 'Up to date.');
      setGone(goneNumbers(p, fps));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/no longer valid/.test(m)) setStopped(m);
      else setNote(`Push failed: ${m} It tries again after the next change, or press Push now.`);
    } finally {
      busy.current = false;
    }
  }, []);

  // Cards pushed before that the project no longer has (joined into another, deleted): removed only when the owner asks.
  const remove = useCallback(async () => {
    const p = latest.current;
    if (busy.current || !p.settings.pushKey || !gone.length) return;
    if (!window.confirm(`Remove card${gone.length === 1 ? '' : 's'} ${gone.join(', ')} from the workspace? Their comments go too. This cannot be undone.`)) return;
    busy.current = true;
    try {
      const r = (await rpc('tm_push_remove', { p_key: p.settings.pushKey, p_numbers: gone })) as { removed: string[]; kept: string[] };
      const pushed = await get<Pushed>(PUSHED);
      const fps = pushed?.key === p.settings.pushKey ? { ...pushed.fps } : {};
      // A number the server neither removed nor kept is already gone from the workspace: forget it too.
      for (const n of gone) if (!r.kept.includes(n)) delete fps[n];
      await set(PUSHED, { key: p.settings.pushKey, fps });
      setGone(r.kept);
      setNote(`${r.removed.length ? `Removed ${r.removed.join(', ')}.` : ''}${r.kept.length ? ` Kept ${r.kept.join(', ')}: already given out, remove them in the workspace.` : ''}`.trim());
    } catch (e) {
      setNote(`Remove failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      busy.current = false;
    }
  }, [gone]);

  // A few minutes after the last change, push what changed (and once on opening, for changes made while it was closed).
  useEffect(() => {
    if (!key || stopped) return;
    let alive = true;
    void get<Pushed>(PUSHED).then((pushed) => {
      if (!alive) return;
      setWaiting(changed(project, pushed).length);
      setGone(pushed?.key === key ? goneNumbers(project, pushed.fps) : []);
    });
    const t = setTimeout(() => void push(), PUSH_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [project, key, stopped, push]);

  if (!key) return null;
  return (
    <div className="side-push muted tiny" aria-live="polite">
      <p className="side-label">Auto-push</p>
      {stopped ? (
        <p>{stopped}</p>
      ) : (
        <>
          <p>
            To {workspace || 'the workspace'}: {waiting ? `${waiting} changed card${waiting === 1 ? '' : 's'} go in a few minutes.` : 'up to date.'}
          </p>
          {note && <p>{note}</p>}
          {waiting > 0 && (
            <button className="btn" onClick={() => void push()}>
              Push now
            </button>
          )}
          {gone.length > 0 && (
            <>
              <p>
                Not in this project any more: {gone.join(', ')}. They stay in the workspace until you remove them.
              </p>
              <button className="btn" onClick={() => void remove()}>
                Remove {gone.length} card{gone.length === 1 ? '' : 's'}…
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
const prefixed = (i: { image: string; thumb: string }) => ({ p_image: i.image, p_thumb: i.thumb });
