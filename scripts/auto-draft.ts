// Makes the automatic first draft for a territory request. Run by .github/workflows/auto-draft.yml when the
// request form stores a boundary file (Supabase sends a repository_dispatch), or by hand for a local file:
//   npx tsx scripts/auto-draft.ts <request-id>          (needs SUPABASE_URL, SUPABASE_ANON_KEY, TM_AUTO_SECRET)
//   npx tsx scripts/auto-draft.ts --queue               (every queued request; the workflow runs this every 15 minutes)
//   npx tsx scripts/auto-draft.ts --file boundary.kml   (writes boundary.draft.kml and boundary.draft.txt; uses
//                                                         boundary.osm.json as map data when it exists; with
//                                                         CARDS_DIR=folder also draws every card there, sends nothing)
// The cards are drawn by the built app (npm run build) in a headless browser (Playwright's Chromium, or PW_CHANNEL=chrome).
// This repository is public, so the job log shows counts only, never names or places.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { readKml, territoriesKml } from '../src/geo/kml';
import type { OsmData, Project } from '../src/types';
import type { DrawnCard, drawCard } from '../src/autoCards';
import { autoLandmarks } from '../src/geo/landmarks';
import { fetchOsm } from '../src/geo/osm';
import { boundaryOf, draftProject, summaryText, wishOf } from '../src/auto/draft';
import { union, toJsts, clean } from '../src/geo/core';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const realFetch = globalThis.fetch;
// Overpass rejects Node's default user agent.
const osmFetch: typeof fetch = (u, init) => realFetch(u, { ...init, headers: { 'User-Agent': 'TerritoryManager/0.1 (auto draft)', Accept: 'application/json' } });

/** The free Overpass servers are often busy for a few minutes: try again after 1, 3 and 9 minutes. */
async function osmFor(bbox: [number, number, number, number]): Promise<OsmData> {
  globalThis.fetch = osmFetch;
  try {
    for (let i = 0; ; i++) {
      try {
        return await fetchOsm(bbox, () => {});
      } catch (e) {
        if (i === 3) throw e;
        console.log(`map servers busy, retrying in ${3 ** i} min`);
        await new Promise((r) => setTimeout(r, 3 ** i * 60_000));
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function draft(file: File, congregation: string, details = '', cache?: string) {
  const shapes = await readKml(file);
  const boundary = boundaryOf(shapes);
  const e = clean(union([toJsts(boundary)])).getEnvelopeInternal();
  const bbox: [number, number, number, number] = [e.getMinX() - 0.002, e.getMinY() - 0.002, e.getMaxX() + 0.002, e.getMaxY() + 0.002];
  const cached = cache && existsSync(cache);
  const osm: OsmData = cached ? JSON.parse(readFileSync(cache, 'utf8')) : await osmFor(bbox);
  if (cache && !cached) writeFileSync(cache, JSON.stringify(osm));
  console.log(`map data: ${osm.lines.length} lines, ${osm.buildings.length} buildings`);
  const drafted = draftProject(boundary, osm, congregation, { ...wishOf(details), shapes });
  const { summary } = drafted;
  // Landmarks on each border, as "Find landmarks on the borders" in the generator would pick them.
  const project: Project = { ...drafted.project, territories: drafted.project.territories.map((t) => ({ ...t, landmarks: osm.pois ? autoLandmarks(t.geometry, osm) : [] })) };
  console.log(`draft: ${summary.territories} territories${summary.kept ? ' (kept as drawn)' : summary.asked ? ` (asked ${summary.asked})` : ''}, ${summary.merges.length} merge ideas, ${summary.warnings.length} notes`);
  return { project, kml: territoriesKml(`${congregation || 'Congregation'} (automatic draft)`, project.territories), text: summaryText(congregation || 'this congregation', summary) };
}

/** A Supabase function call; `secret` adds the draft job's secret, which the card pushes do not take. */
async function call<T>(name: string, args: Record<string, unknown>, secret = true): Promise<T> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  const auto = process.env.TM_AUTO_SECRET;
  if (!url || !key || !auto) throw new Error('SUPABASE_URL, SUPABASE_ANON_KEY and TM_AUTO_SECRET must be set');
  const res = await realFetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' }, // a publishable key goes in apikey only, never as a Bearer token
    body: JSON.stringify(secret ? { p_secret: auto, ...args } : args),
  });
  if (!res.ok) throw new Error(`${name} failed: HTTP ${res.status}`);
  // A function that returns nothing answers with an empty body.
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}
const rpc = <T>(name: string, args: Record<string, unknown>) => call<T>(name, args);

/**
 * Draws every card with the generator's own code in a headless browser (the built app at /?auto-cards) and saves it
 * into the request's workspace, then opens the owner check, which emails "Cards ready for your check".
 * Skipped when the workspace already has cards or is being checked. Returns a line for the draft email.
 */
async function makeCards(id: string, project: Project): Promise<string> {
  const key = await rpc<string | null>('tm_auto_cards_key', { p_request: id });
  if (!key) return 'Cards: not made automatically, because the workspace already has cards or is being checked.';
  let made = 0;
  try {
    await drawAll(project, async (c) => {
      await call('tm_push_territory', { p_key: key, p_number: c.number, p_name: c.name, p_map_url: c.mapUrl, p_image: c.image, p_thumb: c.thumb, p_boundary: c.boundary }, false);
      await call('tm_push_points', { p_key: key, p_number: c.number, p_points: c.landmarks ?? [] }, false);
      made++;
    });
  } catch (e) {
    return `Cards: stopped after ${made} of ${project.territories.length} (${e instanceof Error ? e.message : e}). Only those are in the workspace; make the rest in the generator.`;
  }
  const n = await rpc<number>('tm_auto_cards_done', { p_request: id });
  console.log(`cards: ${n} in the workspace`);
  return `Cards: ${n} made automatically, with landmarks on the borders. They wait for your check in the workspace.`;
}

// A card that never finishes (map tiles that never load) must not hold the job: the draft is still saved and emailed.
const CARD_MS = 120_000;
const timed = <T>(work: Promise<T>, ms: number, why: string) =>
  new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(why)), ms);
    work.then(done, fail).finally(() => clearTimeout(timer));
  });

/** Serves the built app (npm run build first), opens /?auto-cards headless and hands each drawn card to `onCard`. */
async function drawAll(project: Project, onCard: (c: DrawnCard) => Promise<void>) {
  const [{ chromium }, { preview }] = await Promise.all([import('playwright'), import('vite')]);
  const server = await preview({ preview: { port: 4173 }, logLevel: 'silent' });
  // MapLibre needs WebGL: a headless browser gets it from the software renderer. PW_CHANNEL=chrome uses an installed Chrome.
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? 'http://localhost:4173/'}?auto-cards`);
    await page.waitForFunction(() => 'tmDrawCard' in window, null, { timeout: 60_000 });
    for (const [i, t] of project.territories.entries()) {
      const c = await timed(page.evaluate(([t, s]) => (window as unknown as { tmDrawCard: typeof drawCard }).tmDrawCard(t, s), [t, project.settings] as const), CARD_MS, `card ${t.number} was not drawn within ${CARD_MS / 1000} seconds`);
      await onCard(c);
      if ((i + 1) % 10 === 0) console.log(`cards: ${i + 1} of ${project.territories.length}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

const [arg, path] = process.argv.slice(2);
if (arg === '--file') {
  const out = await draft(new File([readFileSync(path)], path.replace(/^.*[\\/]/, '')), '', process.env.DETAILS, path.replace(/\.km[lz]$/i, '.osm.json')); // DETAILS='[Territories: 60+]' tries a request's wishes
  writeFileSync(path.replace(/\.km[lz]$/i, '.draft.kml'), out.kml);
  writeFileSync(path.replace(/\.km[lz]$/i, '.draft.txt'), out.text);
  const dir = process.env.CARDS_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await drawAll(out.project, async (c) => writeFileSync(join(dir, `${c.number}.${c.image.startsWith('data:image/webp') ? 'webp' : 'jpg'}`), Buffer.from(c.image.split(',')[1], 'base64')));
  }
} else if (arg === '--queue') {
  // Scheduled run: draft every request still queued (one that no dispatch started). Without the secret yet, do nothing.
  if (!process.env.TM_AUTO_SECRET) console.log('TM_AUTO_SECRET is not set yet; nothing to do');
  else for (const id of await rpc<string[]>('tm_auto_queue', {})) await draftRequest(id).catch((e) => console.log(`a draft failed: ${e instanceof Error ? e.message : e}`));
} else {
  if (!/^[0-9a-f-]{36}$/i.test(arg ?? '')) throw new Error('Give a request id');
  await draftRequest(arg);
}

async function draftRequest(id: string) {
  const req = await rpc<{ congregation: string; name: string; data: string; details?: string } | null>('tm_auto_request', { p_request: id });
  if (!req) {
    console.log('nothing to do (no boundary file, or a draft exists already)');
    return;
  }
  try {
    const out = await draft(new File([Buffer.from(req.data, 'base64')], req.name), req.congregation, req.details);
    // The cards first, so the draft email can say they are already in the workspace.
    const cards = await makeCards(id, out.project).catch((e: unknown) => `Cards: not made automatically (${e instanceof Error ? e.message : e}).`);
    await rpc('tm_auto_draft_save', { p_request: id, p_kml: out.kml, p_summary: `${out.text}\n\n${cards}` });
  } catch (e) {
    // Tell the owner, so a failed draft never goes unnoticed; the message has no names in it.
    await rpc('tm_auto_draft_save', { p_request: id, p_kml: null, p_summary: `The automatic draft failed: ${e instanceof Error ? e.message : e}` });
    throw e;
  }
}
