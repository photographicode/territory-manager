// Automatic first draft of a congregation's territories from its boundary: split, number, suggest
// locality names, and point out territories worth merging. Runs without a browser (GitHub Actions)
// and gives a normal generator project, so the owner opens it and carries on by hand.
import { autoSplit, BuildingIndex, clean, shapeScore, sweepOrder, suggestLocality, toJsts, union, toArea } from '../geo/core';
import { styleOf, type Style } from '../geo/style';
import { borderReport } from '../geo/borders';
import { autoLandmarks } from '../geo/landmarks';
import type { ImportedShape } from '../geo/kml';
import { defaultSettings, MIN_TERRITORIES, newProject, uid, type Area, type OsmData, type Project, type Territory } from '../types';

/**
 * House counts learned from the owner's hand-drawn My Maps (Aroor 124 and Peechi 39 territories,
 * 2026-11-18): median 140–240 houses, few under 60 or over 400; inner borders follow local roads
 * (67–95%), seldom main roads or rail, and are rarely drawn freehand (0–11%).
 */
export const LEARNED = {
  min: 150,
  max: 250,
  /** Below this a territory is too small to stand alone. */
  tooFew: 60,
  /** A merge may make a territory this big (the largest hand-drawn ones). */
  mergeUpTo: 400,
  /** Hand-drawn medians, to compare a draft against. */
  compact: 0.58,
  freeDrawn: 0.11,
};

/**
 * The owner's best Yelahanka cards (19-25, 2026-12-17) hold 95-132 houses in compact blocks. Drafts split
 * that small, as many territories as the roads allow, and the reviewer picks which neighbours to merge.
 */
export const SMALL = { min: 60, max: 130 };

/** What the request form asked for, read from the bracket labels at the start of the request details. */
export interface Wish {
  /** "[Territories: 60+]": make this many territories. */
  count?: number;
  /** "[Now: Done up to step 2 …]" or later: the file holds the congregation's own territories. */
  drawn?: boolean;
}
export function wishOf(details = ''): Wish {
  const m = /\[Territories: (\d+)\+?\]/.exec(details);
  const count = Math.max(MIN_TERRITORIES, m ? Math.min(+m[1], 400) : 0);
  return { count,...(/\[Now: Done up to step [2-9]/.test(details) ? { drawn: true } : {}) };
}

/** A file of five or more shapes is a set of territories already drawn, not a boundary in parts. */
export const looksDrawn = (shapes: unknown[]) => shapes.length >= 5;

/** House counts for a wanted number of territories: around the average, give or take a quarter. */
export function sizesFor(houses: number, count: number, base = LEARNED): typeof LEARNED {
  const avg = Math.max(1, houses / count);
  return { ...base, min: Math.round(avg * 0.75), max: Math.round(avg * 1.25), tooFew: Math.round(avg * 0.4), mergeUpTo: Math.round(avg * 1.6) };
}

export interface MergeIdea {
  numbers: [string, string];
  houses: number;
  why: string;
}
export interface DraftSummary {
  territories: number;
  houses: number;
  names: { number: string; locality: string; localityMl: string; houses: number }[];
  /** Localities given to more than one territory; the admin may want them told apart. */
  sharedNames: { locality: string; numbers: string[] }[];
  merges: MergeIdea[];
  /** Territories with a straight cut where no road was found. */
  check: string[];
  style: Style;
  /** Plain-language notes where the draft looks unlike the hand-drawn maps. */
  warnings: string[];
  /** The number of territories the request asked for. */
  asked?: number;
  /** The congregation's own territories were kept as they are. */
  kept?: boolean;
}

/** Length (degrees) of border two areas share. */
function shared(a: Area, b: Area): number {
  try {
    const ga = clean(toJsts(a));
    const gb = clean(toJsts(b));
    if (!ga.getEnvelopeInternal().intersects(gb.getEnvelopeInternal())) return 0;
    return ga.getBoundary().intersection(gb.buffer(2e-5)).getLength();
  } catch {
    return 0; // shapes JSTS cannot overlay are treated as not touching
  }
}

/**
 * Merge ideas: every territory under `tooFew` houses goes with the neighbour it shares the longest
 * border with, and two touching territories both under `min` go together, as long as the result
 * stays within `mergeUpTo`. Each territory appears in at most one idea.
 */
export function mergeIdeas(ts: Pick<Territory, 'number' | 'buildings' | 'geometry'>[], opt = LEARNED): MergeIdea[] {
  const used = new Set<string>();
  const out: MergeIdea[] = [];
  const small = ts.filter((t) => t.buildings < opt.min).sort((a, b) => a.buildings - b.buildings);
  for (const t of small) {
    if (used.has(t.number)) continue;
    const best = ts
      .filter((o) => o !== t && !used.has(o.number) && t.buildings + o.buildings <= opt.mergeUpTo)
      .filter((o) => t.buildings < opt.tooFew || o.buildings < opt.min)
      .map((o) => ({ o, len: shared(t.geometry, o.geometry) }))
      .filter((x) => x.len > 0)
      .sort((a, b) => b.len - a.len)[0];
    if (!best) continue;
    used.add(t.number).add(best.o.number);
    out.push({
      numbers: [t.number, best.o.number],
      houses: t.buildings + best.o.buildings,
      why: t.buildings < opt.tooFew ? `${t.number} has only ${t.buildings} houses` : `both are small (${t.buildings} and ${best.o.buildings} houses)`,
    });
  }
  return out;
}

/** "Territory 12 - Market Road" → number 12, locality Market Road; anything else keeps its place in the sweep. */
export function nameParts(name: string, fallback: number): { number: string; locality: string } {
  const m = /^\s*(?:territory|terr?\.?|t)?\s*#?\s*(\d+[a-z]?)\s*(?:[-–:.,]\s*(.*))?$/i.exec(name);
  if (m) return { number: m[1], locality: (m[2] ?? '').trim() };
  // "House to House 84": the number at the end; the words before it are a label, not a locality.
  const end = /(\d+[a-z]?)\s*$/i.exec(name);
  return end ? { number: end[1], locality: '' } : { number: String(fallback), locality: name.trim() };
}

export function draftProject(
  boundary: Area,
  osm: OsmData,
  congregation = '',
  wish: Wish & { shapes?: ImportedShape[] } = {},
): { project: Project; summary: DraftSummary } {
  const index = new BuildingIndex(osm.buildings);
  const kept = !!wish.shapes && (wish.drawn || looksDrawn(wish.shapes));
  const opt = wish.count && !kept ? sizesFor(index.count(clean(toJsts(boundary))), wish.count) : LEARNED;
  let territories: Territory[];
  if (kept) {
    // Their own territories: keep every shape, count its houses and fill in only a missing locality name.
    const taken = new Set<string>();
    territories = sweepOrder(wish.shapes!).map((s, i) => {
      const n = nameParts(s.name, i + 1);
      // Two shapes with the same number keep the first; the other gets its place in the sweep, marked so it is checked.
      if (taken.has(n.number)) n.number = `${i + 1}?`;
      taken.add(n.number);
      return { id: uid(), number: n.number, locality: n.locality || suggestLocality(s.geometry, osm.places, 'en'), geometry: s.geometry, buildings: index.count(clean(toJsts(s.geometry))) };
    });
  } else {
    // A wanted number is a minimum: smaller territories than SMALL only when it asks for more of them.
    const pieces = autoSplit(boundary, osm, { min: Math.min(opt.min, SMALL.min), max: Math.min(opt.max, SMALL.max), levels: [true, true, true, true], evenBy: 'houses', water: 'include' });
    territories = sweepOrder(pieces).map((r, i) => ({
      id: uid(),
      number: String(i + 1),
      locality: suggestLocality(r.geometry, osm.places, 'en'),
      geometry: r.geometry,
      buildings: r.buildings,
      ...(r.straightCut ? { needsCheck: true } : {}),
    }));
  }
  // A border no one can find on the ground (no road, railway, river or lake edge along it) or a tail
  // sticking out is marked for the owner's check before anyone sees the cards.
  if (!kept) {
    const { rows } = borderReport(territories.map((t) => t.geometry), boundary, osm);
    rows.forEach((r, i) => {
      const shape = shapeScore(clean(toJsts(territories[i].geometry)));
      const why = [shape < 0.7 ? 'its shape is long or ragged' : '', r.off > 0.25 ? `${Math.round(r.off * 100)}% of its border follows no road, railway or water` : '', r.tail > 0.04 ? 'it has a thin tail or strip' : ''].filter(Boolean);
      if (why.length) Object.assign(territories[i], { needsCheck: true, notes: `Check: ${why.join('; ')}.` });
    });
  }
  // A wanted number is kept: no merge ideas then, and none for territories the congregation drew.
  const merges = kept || wish.count ? [] : mergeIdeas(territories, opt);
  for (const m of merges)
    for (const [a, b] of [m.numbers, [m.numbers[1], m.numbers[0]]]) {
      const t = territories.find((x) => x.number === a)!;
      t.notes = `Suggested: merge with ${b} (${m.why}; ${m.houses} houses together).`;
    }

  // Landmarks on each border, for the reviewer to keep, rename or delete.
  for (const t of territories) if (!t.landmarks?.length) t.landmarks = autoLandmarks(t.geometry, osm);

  const byName = new Map<string, string[]>();
  for (const t of territories) if (t.locality) byName.set(t.locality, [...(byName.get(t.locality) ?? []), t.number]);
  const style = styleOf(territories.map((t) => t.geometry), osm, index);
  const warnings: string[] = [];
  if (wish.count && !kept && territories.length < wish.count)
    warnings.push(`You asked for ${wish.count} territories; the roads allowed ${territories.length}.`);
  if (wish.count && !kept && opt.max > LEARNED.mergeUpTo)
    warnings.push(`${wish.count} territories gives about ${Math.round((opt.min + opt.max) / 2)} houses in each; hand-drawn ones hold ${LEARNED.min}–${LEARNED.max}.`);
  if (wish.count && !kept && opt.min < LEARNED.tooFew) warnings.push(`${wish.count} territories leaves only about ${Math.round((opt.min + opt.max) / 2)} houses in each.`);
  if (kept) {
    /* their own shapes: no style notes */
  } else if (style.compact.median < opt.compact * 0.8)
    warnings.push(`Shapes are less compact than your hand-drawn maps (${style.compact.median.toFixed(2)} vs ${opt.compact}).`);
  if (!kept && style.border.none > opt.freeDrawn * 1.5)
    warnings.push(`${Math.round(style.border.none * 100)}% of borders follow no road (yours: about ${Math.round(opt.freeDrawn * 100)}%).`);
  const unnamed = territories.filter((t) => !t.locality).length;
  if (unnamed) warnings.push(`${unnamed} territories have no locality name on OpenStreetMap.`);

  const project: Project = {
    ...newProject(),
    boundary: { type: 'Feature', properties: { name: congregation }, geometry: boundary },
    territories,
    settings: { ...defaultSettings(), congregation, minBuildings: opt.min, maxBuildings: opt.max },
  };
  return {
    project,
    summary: {
      territories: territories.length,
      houses: territories.reduce((n, t) => n + t.buildings, 0),
      names: territories.map((t) => ({ number: t.number, locality: t.locality, localityMl: suggestLocality(t.geometry, osm.places, 'ml'), houses: t.buildings })),
      sharedNames: [...byName].filter(([, ns]) => ns.length > 1).map(([locality, numbers]) => ({ locality, numbers })),
      merges,
      check: territories.filter((t) => t.needsCheck).map((t) => t.number),
      style,
      warnings,
      ...(wish.count && !kept ? { asked: wish.count } : {}),
      ...(kept ? { kept } : {}),
    },
  };
}

/** The owner's email: names to check, merges to consider, and what looks unusual. */
export function summaryText(congregation: string, s: DraftSummary): string {
  const how = s.kept ? ' (their own territories, kept as drawn)' : s.asked ? ` (asked for ${s.asked})` : '';
  const lines = [
    `Automatic draft for ${congregation}: ${s.territories} territories${how}, about ${s.houses.toLocaleString('en-IN')} houses.`,
    '',
    'LOCALITY NAMES (from OpenStreetMap; please check):',
    ...s.names.map((n) => `  ${n.number}. ${n.locality || '(no name found)'}${n.localityMl && n.localityMl !== n.locality ? ` / ${n.localityMl}` : ''} (${n.houses} houses)`),
  ];
  if (s.sharedNames.length) lines.push('', 'SAME NAME ON SEVERAL TERRITORIES:', ...s.sharedNames.map((x) => `  ${x.locality}: ${x.numbers.join(', ')}`));
  lines.push('', 'COULD BE MERGED:', ...(s.merges.length ? s.merges.map((m) => `  ${m.numbers.join(' + ')}: ${m.why}, ${m.houses} together`) : ['  none']));
  if (s.check.length) lines.push('', `STRAIGHT CUTS TO CHECK (no road found): ${s.check.join(', ')}`);
  if (s.warnings.length) lines.push('', 'NOTES:', ...s.warnings.map((w) => `  ${w}`));
  return lines.join('\n');
}

/** One boundary from the shapes of a KML: their union (a congregation map may come in parts). */
export const boundaryOf = (shapes: { geometry: Area }[]): Area => toArea(clean(union(shapes.map((s) => clean(toJsts(s.geometry))))));
