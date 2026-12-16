// Landmarks picked automatically for a card (owner, 2026-12-17): junctions, shops, hospitals and the like that help
// someone find the territory, and STRICTLY on its border: never well inside or outside it.
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import { clean, toJsts } from './core';
import { MAX_LANDMARKS, type Area, type Landmark, type OsmData } from '../types';

const factory = new GeometryFactory();
/** How far from the border line a landmark may be: about the width of a road and its roadside. */
export const ON_BORDER_M = 25;

// Better known places come first when there are more than fit on a card.
const WEIGHT: Record<string, number> = {
  junction: 5, hospital: 5, station: 5, bus_station: 4, place_of_worship: 4, school: 4, college: 4, university: 4,
  police: 4, post_office: 3, bank: 3, fuel: 3, marketplace: 3, townhall: 3, cinema: 3, clinic: 3, park: 3, stadium: 3, traffic_signals: 3,
  level_crossing: 3, halt: 3, library: 2, community_centre: 2, pharmacy: 2, bus_stop: 2, shop: 1, playground: 1,
};

/** Up to MAX_LANDMARKS named spots on the territory's border, spread round it, corners and well-known places first. */
export function autoLandmarks(area: Area, osm: OsmData, max = MAX_LANDMARKS): Landmark[] {
  const g = clean(toJsts(area));
  const border = g.getBoundary();
  const env = border.getEnvelopeInternal();
  const m = 111320 * Math.cos((((env.getMinY() + env.getMaxY()) / 2) * Math.PI) / 180); // metres per degree
  const reach = ON_BORDER_M / m;
  const pt = (c: [number, number]) => factory.createPoint(new Coordinate(c[0], c[1]));
  const near = (c: [number, number]) => c[0] > env.getMinX() - reach && c[0] < env.getMaxX() + reach && c[1] > env.getMinY() - reach && c[1] < env.getMaxY() + reach;
  const onBorder = (c: [number, number]) => near(c) && border.distance(pt(c)) <= reach;

  // Corners: border points where it turns sharply. A spot close to one scores higher.
  const ring = border.getCoordinates();
  const corners: [number, number][] = [];
  for (let i = 1; i < ring.length - 1; i++) {
    const [a, b, c] = [ring[i - 1], ring[i], ring[i + 1]];
    const t = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
    if (Math.min(t, 2 * Math.PI - t) > Math.PI / 4) corners.push([b.x, b.y]);
  }
  const atCorner = (c: [number, number]) => corners.some((k) => Math.hypot(k[0] - c[0], k[1] - c[1]) * m < 40);

  const cands: { text: string; at: [number, number]; w: number }[] = [];
  // Junctions: a point on the border shared by two roads, at least one of them named.
  const ways = new Map<string, { names: Set<string>; n: number; at: [number, number] }>();
  for (const l of osm.lines) {
    if (l.level > 2) continue;
    for (const c of l.coords as [number, number][]) {
      if (!onBorder(c)) continue;
      const k = `${c[0].toFixed(7)},${c[1].toFixed(7)}`;
      const j = ways.get(k) ?? { names: new Set<string>(), n: 0, at: c };
      j.n++;
      if (l.name) j.names.add(l.name);
      ways.set(k, j);
    }
  }
  for (const j of ways.values()) {
    // One road whose map line is split in two is not a junction: it needs two names, or three roads meeting.
    if (!j.names.size || (j.names.size < 2 && j.n < 3)) continue;
    const names = [...j.names].sort();
    cands.push({ text: names.length > 1 ? `${names[0]} / ${names[1]}` : `${names[0]} junction`, at: j.at, w: WEIGHT.junction + (names.length > 1 ? 1 : 0) });
  }
  for (const p of osm.pois ?? []) if (onBorder(p.at)) cands.push({ text: p.name, at: p.at, w: WEIGHT[p.kind] ?? 1 });

  // Best first, kept apart so they spread round the border.
  const gap = Math.max(80, (border.getLength() * m) / (max * 2)) / m;
  const picked: typeof cands = [];
  const seen = new Set<string>();
  for (const c of cands.map((c) => ({ ...c, w: c.w + (atCorner(c.at) ? 3 : 0) })).sort((a, b) => b.w - a.w)) {
    if (picked.length >= max) break;
    if (seen.has(c.text) || picked.some((p) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) < gap)) continue;
    seen.add(c.text);
    picked.push(c);
  }
  return picked.map(({ text, at }) => ({ text, at, box: at }));
}
