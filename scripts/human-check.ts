// How "hand-drawn" a split looks, by the owner's rules (2026-12-16): main roads are outer edges (no
// territory has a main road running through it), and territories are compact, walkable blocks.
// Usage: npx tsx scripts/human-check.ts <territories.kml> <osm.json>   (counts only; LIST=1 adds one row per territory)
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { kml } from '@tmcw/togeojson';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import { toJsts, clean } from '../src/geo/core';
import type { Area, OsmData } from '../src/types';

const [file, osmFile] = process.argv.slice(2);
const factory = new GeometryFactory();
const fc = kml(new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/xml') as unknown as Document);
const ts = fc.features.filter((f) => f.geometry && /Polygon/.test(f.geometry.type)).map((f) => ({ name: String(f.properties?.name ?? ''), g: clean(toJsts(f.geometry as Area)) }));
const osm: OsmData = JSON.parse(readFileSync(osmFile, 'utf8'));
const m = 111320 * Math.cos((ts[0].g.getInteriorPoint().getY() * Math.PI) / 180); // metres per degree
const main = osm.lines.filter((l) => l.level <= 1 && l.coords.length > 1).map((l) => factory.createLineString(l.coords.map(([x, y]) => new Coordinate(x, y))));
const rows = ts.map(({ name, g }) => {
  const pp = (4 * Math.PI * g.getArea()) / g.getLength() ** 2;
  // A main road more than 25 m inside the territory runs through it instead of along its edge.
  const core = g.buffer(-25 / m);
  const env = core.getEnvelopeInternal();
  let through = 0;
  for (const r of main) if (env.intersects(r.getEnvelopeInternal())) through += core.intersection(r).getLength() * m;
  return { name, pp, through, km2: (g.getArea() * m * m) / 1e6 };
});
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const med = (xs: number[]) => sorted(xs)[Math.floor(xs.length / 2)];
const crossed = rows.filter((r) => r.through > 100);
const km2 = sorted(rows.map((r) => r.km2));
console.log(`territories ${rows.length}; compactness median ${med(rows.map((r) => r.pp)).toFixed(2)} (hand-drawn ~0.58), under 0.30: ${rows.filter((r) => r.pp < 0.3).length}`);
console.log(`main road through (>100 m inside): ${crossed.length} territories, ${Math.round(crossed.reduce((a, r) => a + r.through, 0))} m`);
console.log(`area km2: min ${km2[0].toFixed(2)}, median ${med(km2).toFixed(2)}, max ${km2[km2.length - 1].toFixed(2)}`);
if (process.env.LIST) for (const r of rows) console.log(`${r.name}\t${r.pp.toFixed(2)}\t${Math.round(r.through)}\t${r.km2.toFixed(2)}`);
