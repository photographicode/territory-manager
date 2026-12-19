// Opens a workspace's cards in the generator (territory site → workspace → Edit in generator). Cards made by the draft job
// exist only in the workspace, so this is how they are edited: outlines, names, map links, landmarks and the review
// comments come in one message with a fresh push key. The project open before stays on this device (the shelf) and comes
// back, with its own card settings and landmark boxes, when its workspace is opened again.
import { get, set } from 'idb-keyval';
import { applyIncomingNames } from './incomingNames';
import { mergeAreas } from './geo/core';
import { outline } from './sync';
import type { NamedTerritory, OpenedTerritory, OpenedWorkspace } from './handoff';
import { defaultSettings, newProject, uid, type Area, type Project, type Territory } from './types';

const SHELF = 'territory-manager:shelf:';
const isFor = (p: Project, w: OpenedWorkspace) => p.settings.workspaceId === w.workspace || (!!w.request && p.settings.requestId === w.request);
const numbers = (ts: { number: string }[]) => ts.map((t) => t.number).sort().join('\n');
const placeholder = (t: OpenedTerritory) => !t.name || t.name === `Territory ${t.number}`;

/** True when the card here shows what the workspace already has, so it need not be pushed again. */
export function sameAsWorkspace(t: Territory, p: Project, w: OpenedTerritory): boolean {
  const o = outline(t, p.settings);
  const g = (typeof o.boundary === 'string' ? JSON.parse(o.boundary) : o.boundary) as Area;
  // Compared field by field: the database returns object keys in its own order.
  return (
    o.name === w.name &&
    o.mapUrl === w.mapUrl &&
    g.type === w.boundary.type &&
    JSON.stringify(g.coordinates) === JSON.stringify(w.boundary.coordinates) &&
    JSON.stringify((o.landmarks ?? []).map((l) => [l.name, l.lng, l.lat])) === JSON.stringify(w.points.map((l) => [l.name, l.lng, l.lat]))
  );
}

/** The project for an opened workspace, and the numbers of the cards already in the workspace as they are here.
 * `kept` is this workspace's own project from this device; it is used when it has the same territory numbers.
 * `name` puts the localities and landmarks on the cards (it places the landmark boxes, which needs a browser). */
export function projectFor(
  w: OpenedWorkspace,
  kept: Project | undefined,
  name: (p: Project, n: NamedTerritory[]) => { project: Project } = applyIncomingNames,
): { project: Project; pushed: string[]; held: string[]; note: string } {
  const link = (p: Project): Project => ({
    ...p,
    settings: { ...p.settings, workspaceId: w.workspace, requestId: w.request ?? p.settings.requestId, pushKey: w.key, congregation: p.settings.congregation || w.name },
  });
  let project: Project;
  let note: string;
  let own = false;
  // The workspace's names and landmarks, as pushed and as the congregation's admin fixed them on the review link.
  const named = w.territories.map((t) => ({ number: t.number, locality: placeholder(t) ? '' : t.name, points: t.points }));
  if (kept && numbers(kept.territories) === numbers(w.territories)) {
    // shortcut: a change made here and not pushed yet (auto-push waits 5 minutes) is replaced by the workspace's; push first.
    project = name(link(kept), named).project;
    own = true;
    note = `Opened your project for ${w.name} from this device, with the comments from the workspace.`;
  } else {
    // Default card settings, never the previous project's (its push key and card wording belong to another workspace).
    const territories: Territory[] = w.territories.map((t) => ({ id: uid(), number: t.number, locality: '', geometry: t.boundary, buildings: 0, ...(t.mapUrl ? { mapUrl: t.mapUrl } : {}) }));
    const base = link({ ...newProject(), settings: { ...defaultSettings(), congregation: w.name }, territories, finalized: true });
    if (territories.length) base.boundary = { type: 'Feature', properties: {}, geometry: mergeAreas(territories.map((t) => t.geometry)) };
    project = name(base, named).project;
    note =
      `Opened ${w.territories.length} cards from the workspace ${w.name}. Card text and colours are the defaults: check Print before you change a card.` +
      (kept ? ' The project for it on this device has other territory numbers, so it was not used; it is still kept.' : '');
  }
  const by = new Map(w.territories.map((t) => [t.number, t]));
  project = {
    ...project,
    territories: project.territories.map((t) => {
      const { review: _old, ...rest } = t;
      const s = by.get(t.number);
      return s && (s.comment || s.ok) ? { ...rest, review: { comment: s.comment, ok: s.ok } } : rest;
    }),
  };
  // A stale card is redrawn at once only with this device's own card settings; with the defaults it waits for "Redraw".
  const stale = project.territories.filter((t) => by.get(t.number)?.stale).map((t) => t.number);
  const held = own ? [] : stale;
  const pushed = project.territories.filter((t) => by.has(t.number) && !(own && by.get(t.number)!.stale) && sameAsWorkspace(t, project, by.get(t.number)!)).map((t) => t.number);
  const comments = project.territories.filter((t) => t.review?.comment).length;
  if (comments) note += ` ${comments} card${comments === 1 ? ' has a comment' : 's have comments'}: see Review.`;
  if (held.length) note += ` Card${held.length === 1 ? '' : 's'} ${held.join(', ')}: the admin fixed the name or landmarks, but the picture still shows the old text. Check the card wording on Print, then press Redraw.`;
  return { project, pushed, held, note };
}

/** Keeps the open project on this device when another workspace is opened, then builds the opened one. */
export async function openWorkspace(current: Project, w: OpenedWorkspace) {
  const mine = isFor(current, w);
  if (current.territories.length && !mine) await set(SHELF + (current.settings.workspaceId || current.settings.requestId || `unlinked-${Date.now()}`), current);
  const kept = mine ? current : ((await get<Project>(SHELF + w.workspace)) ?? (w.request ? await get<Project>(SHELF + w.request) : undefined));
  return projectFor(w, kept);
}

/** House counts by territory id for an opened workspace: from the map data on this device, or downloaded for its area. */
export async function houseCounts(p: Project, report: (detail: string, fraction?: number) => void, signal: AbortSignal): Promise<Record<string, number>> {
  const [{ loadOsm, saveOsm }, { fetchOsm }, { BuildingIndex, countBuildings }] = await Promise.all([import('./store'), import('./geo/osm'), import('./geo/core')]);
  const pts = p.territories.flatMap((t) => (t.geometry.type === 'Polygon' ? [t.geometry.coordinates] : t.geometry.coordinates).flat(2) as unknown as number[][]);
  const pad = 0.002;
  const box: [number, number, number, number] = [
    Math.min(...pts.map((c) => c[0])) - pad,
    Math.min(...pts.map((c) => c[1])) - pad,
    Math.max(...pts.map((c) => c[0])) + pad,
    Math.max(...pts.map((c) => c[1])) + pad,
  ];
  let osm = await loadOsm();
  if (!osm || osm.bbox[0] > box[0] || osm.bbox[1] > box[1] || osm.bbox[2] < box[2] || osm.bbox[3] < box[3]) {
    osm = await fetchOsm(box, report, signal);
    await saveOsm(osm);
  }
  const index = new BuildingIndex(osm.buildings);
  return Object.fromEntries(p.territories.map((t) => [t.id, countBuildings(index, t.geometry)]));
}
