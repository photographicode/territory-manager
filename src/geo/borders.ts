// How clearly a territory's borders can be found on the ground (owner's rule, 2026-12-16): every border
// between two territories should run along something a publisher can see — a road, a railway, a river or
// the edge of a lake — so no one has to guess "from which house" the next territory starts.
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import type { Area, OsmData } from '../types';
import { clean, toJsts, union } from './core';

type G = ReturnType<typeof toJsts>;
const factory = new GeometryFactory();

export interface BorderRow {
  /** Metres of border shared with other territories (not on the congregation's own outline). */
  shared: number;
  /** Share of that border more than `reach` metres from any road, railway, river or lake edge. */
  off: number;
  /** Share of the territory's ground in parts narrower than twice `narrow` metres: tails and strips. */
  tail: number;
}
export interface BorderReport {
  rows: BorderRow[];
  /** Ground inside the boundary that no territory covers, in square metres. */
  gap: number;
}

/** Visible lines on the ground: roads of `maxLevel` and bigger, railways, rivers and lake shores. */
export function visibleLines(osm: OsmData, maxLevel = 2): G[] {
  const lines = osm.lines
    .filter((l) => l.level <= maxLevel && l.coords.length > 1)
    .map((l) => factory.createLineString(l.coords.map(([x, y]) => new Coordinate(x, y))) as G);
  const shores = osm.water.map((w) => toJsts(w).getBoundary() as G);
  return [...lines, ...shores];
}

/**
 * Measure every territory: how much of its shared border is off any visible line, and how much of it
 * is tails or strips. `reach` and `narrow` are in metres.
 */
export function borderReport(areas: Area[], outline: Area, osm: OsmData, reach = 15, narrow = 20, maxLevel = 2): BorderReport {
  const gs = areas.map((a) => clean(toJsts(a)));
  const out = clean(toJsts(outline));
  const m = 111320 * Math.cos((out.getInteriorPoint().getY() * Math.PI) / 180); // metres per degree
  const near = (factory.createGeometryCollection(visibleLines(osm, maxLevel)) as unknown as G).buffer(reach / m);
  const edge = out.getBoundary().buffer(reach / m);
  const rows = gs.map((g) => {
    const border = g.getBoundary().difference(edge);
    const shared = border.getLength() * m;
    const off = shared > 1 ? (border.difference(near).getLength() * m) / shared : 0;
    const opened = g.buffer(-narrow / m).buffer(narrow / m);
    const tail = g.getArea() > 0 ? Math.max(0, g.difference(opened).getArea() / g.getArea()) : 0;
    return { shared, off, tail };
  });
  // Touching territories can fail a plain union; a hair's buffer makes it safe and can't hide a real gap.
  const covered = union(gs.map((g) => g.buffer(0.05 / m)));
  return { rows, gap: out.difference(covered).getArea() * m * m };
}
