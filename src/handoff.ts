// Receives a boundary file from the territory dashboard (territory.congregationassistant.com), which opens this
// page and waits for "ready". Only the window that opened this page, on an allowed origin, can send a file.
import type { Area } from './types';

export const READY = 'tm-generator-ready';
export const IMPORT = 'tm-import';
export const NAMES = 'tm-names';
const MAX_BYTES = 8 * 1024 * 1024;
// Only the territory owner dashboard may send files.
const TRUSTED = ['https://territory.congregationassistant.com'];
// Local development of both apps runs on different localhost ports.
const trusted = (origin: string) => origin === globalThis.location?.origin || TRUSTED.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);

export interface Incoming {
  file: File;
  congregation: string;
  /** The territory request the file came from, so later sends pick that request by themselves. */
  request?: string;
}

/** Parses a message into an import, or null when it is not one we accept. */
export function parseImport(e: Pick<MessageEvent, 'origin' | 'data'>): Incoming | null {
  if (!trusted(e.origin)) return null;
  const d = e.data as { type?: unknown; name?: unknown; congregation?: unknown; bytes?: unknown; request?: unknown } | null;
  if (!d || d.type !== IMPORT || typeof d.name !== 'string' || !(d.bytes instanceof ArrayBuffer)) return null;
  const name = d.name.replace(/^.*[\\/]/, '').slice(0, 200);
  if (!/\.(kml|kmz)$/i.test(name) || !d.bytes.byteLength || d.bytes.byteLength > MAX_BYTES) return null;
  const congregation = typeof d.congregation === 'string' ? d.congregation.trim().slice(0, 150) : '';
  const request = typeof d.request === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.request) ? d.request : undefined;
  return { file: new File([d.bytes], name), congregation, request };
}

export interface NamedTerritory {
  number: string;
  locality: string;
  points: { name: string; lng: number; lat: number }[];
}
/** Parses the names a congregation wrote (sent from the territory dashboard), or null when it is not that. */
export function parseNames(e: Pick<MessageEvent, 'origin' | 'data'>): NamedTerritory[] | null {
  if (!trusted(e.origin)) return null;
  const d = e.data as { type?: unknown; names?: unknown } | null;
  if (!d || d.type !== NAMES) return null;
  return normalizeNames(d.names);
}
/** Checked names: a number, a locality and named landmarks with finite coordinates; null when not a list. */
export function normalizeNames(list: unknown): NamedTerritory[] | null {
  if (!Array.isArray(list) || list.length > 1000) return null;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return list.flatMap((n: { number?: unknown; locality?: unknown; points?: unknown }) => {
    const number = text(n?.number, 20);
    if (!number) return [];
    const points = (Array.isArray(n.points) ? n.points : [])
      .filter((p: { lng?: unknown; lat?: unknown }) => Number.isFinite(p?.lng) && Number.isFinite(p?.lat))
      .map((p: { name?: unknown; lng: number; lat: number }) => ({ name: text(p.name, 80), lng: p.lng, lat: p.lat }))
      .filter((p) => p.name);
    return [{ number, locality: text(n.locality, 150), points }];
  });
}

export const LINKS = 'tm-links';
const MY_MAPS = /^https:\/\/www\.google\.com\/maps\/d\/viewer\?mid=[\w-]{10,100}$/;
/** Parses Google My Maps links by territory number (made on the owner's computer, sent from the dashboard), or null. */
export function parseLinks(e: Pick<MessageEvent, 'origin' | 'data'>): { number: string; mapUrl: string }[] | null {
  if (!trusted(e.origin)) return null;
  const d = e.data as { type?: unknown; links?: unknown } | null;
  if (!d || d.type !== LINKS || !Array.isArray(d.links) || d.links.length > 1000) return null;
  return d.links.flatMap((l: { number?: unknown; mapUrl?: unknown }) =>
    typeof l?.number === 'string' && l.number.trim() && typeof l.mapUrl === 'string' && MY_MAPS.test(l.mapUrl) ? [{ number: l.number.trim().slice(0, 20), mapUrl: l.mapUrl }] : [],
  );
}

export const OPEN = 'tm-workspace';
export interface OpenedTerritory {
  number: string;
  name: string;
  mapUrl: string;
  boundary: Area;
  points: { name: string; lng: number; lat: number }[];
  comment: string;
  ok: boolean;
  /** The admin fixed its name or landmarks after its picture was made: redraw and push it. */
  stale?: boolean;
}
/** A workspace's cards, sent by the territory site's "Edit in generator" with a fresh push key. */
export interface OpenedWorkspace {
  workspace: string;
  name: string;
  request?: string;
  state: string;
  key: string;
  territories: OpenedTerritory[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const ringOk = (r: unknown) => Array.isArray(r) && r.length >= 4 && r.length <= 100_000 && r.every((c) => Array.isArray(c) && finite(c[0]) && finite(c[1]));
const areaOk = (g: { type?: unknown; coordinates?: unknown } | null | undefined): g is Area =>
  !!g && Array.isArray(g.coordinates) && (g.type === 'Polygon' ? g.coordinates.every(ringOk) : g.type === 'MultiPolygon' && g.coordinates.every((p) => Array.isArray(p) && p.every(ringOk)));
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Parses an opened workspace, or null when it is not one we accept. Territories that cannot be read are left out. */
export function parseWorkspace(e: Pick<MessageEvent, 'origin' | 'data'>): OpenedWorkspace | null {
  if (!trusted(e.origin)) return null;
  const d = e.data as { type?: unknown; workspace?: unknown; name?: unknown; request?: unknown; state?: unknown; key?: unknown; territories?: unknown } | null;
  if (!d || d.type !== OPEN || typeof d.workspace !== 'string' || !UUID.test(d.workspace) || typeof d.key !== 'string' || !/^[0-9a-f]{64}$/.test(d.key)) return null;
  if (!Array.isArray(d.territories) || d.territories.length > 1000) return null;
  const territories = d.territories.flatMap((t: { number?: unknown; name?: unknown; mapUrl?: unknown; boundary?: unknown; points?: unknown; comment?: unknown; ok?: unknown; stale?: unknown }) => {
    const number = str(t?.number, 20);
    if (!number || !areaOk(t.boundary as Area)) return [];
    const points = (Array.isArray(t.points) ? t.points : [])
      .slice(0, 30)
      .filter((p: { lng?: unknown; lat?: unknown; name?: unknown }) => finite(p?.lng) && finite(p?.lat) && str(p.name, 80))
      .map((p: { name: string; lng: number; lat: number }) => ({ name: str(p.name, 80), lng: p.lng, lat: p.lat }));
    const mapUrl = str(t.mapUrl, 2000);
    return [{ number, name: str(t.name, 150), mapUrl: /^https:\/\/\S+$/.test(mapUrl) ? mapUrl : '', boundary: t.boundary as Area, points, comment: str(t.comment, 2000), ok: t.ok === true, stale: t.stale === true }];
  });
  const request = typeof d.request === 'string' && UUID.test(d.request) ? d.request : undefined;
  return { workspace: d.workspace, name: str(d.name, 150), request, state: str(d.state, 20), key: d.key, territories };
}

/** Tells the opener this page is ready and calls `onFile` for each accepted file. Returns a cleanup function. */
export function listenForHandoff(
  onFile: (i: Incoming) => void,
  onNames?: (n: NamedTerritory[]) => void,
  onLinks?: (l: { number: string; mapUrl: string }[]) => void,
  onWorkspace?: (w: OpenedWorkspace) => void,
): () => void {
  const opener = window.opener as Window | null;
  if (!opener) return () => undefined;
  const listener = (e: MessageEvent) => {
    if (e.source !== opener) return;
    const got = parseImport(e);
    if (got) onFile(got);
    const names = parseNames(e);
    if (names && onNames) onNames(names);
    const links = parseLinks(e);
    if (links && onLinks) onLinks(links);
    const opened = parseWorkspace(e);
    if (opened && onWorkspace) onWorkspace(opened);
  };
  addEventListener('message', listener);
  // The ready message carries nothing, so any opener origin may receive it; the reply is checked above.
  opener.postMessage({ type: READY }, '*');
  return () => removeEventListener('message', listener);
}
