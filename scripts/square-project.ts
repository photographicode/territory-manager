// Square off a saved project's split along the roads and keep each pond in one territory, keeping card numbers.
// Usage: npx tsx scripts/square-project.ts <project.json> <osm.json> <out.json>
//   SIZE=60-130 uses the sizes the split was made with; FOCUS=5,13,… changes only those cards and where they meet a neighbour.
import { readFileSync, writeFileSync } from 'node:fs';
import { countBuildings, BuildingIndex, squareOffAreas, shapeScore, toJsts, clean } from '../src/geo/core';
import type { OsmData, Project } from '../src/types';

const [projectFile, osmFile, outFile] = process.argv.slice(2);
const project: Project = JSON.parse(readFileSync(projectFile, 'utf8'));
const osm: OsmData = JSON.parse(readFileSync(osmFile, 'utf8'));
const s = project.settings;
const before = project.territories;
const size = process.env.SIZE?.split('-').map(Number);
const focus = process.env.FOCUS?.split(',').map((n) => before.findIndex((t) => t.number === n.trim()));
const after = squareOffAreas(before.map((t) => t.geometry), osm, { min: size?.[0] ?? s.minBuildings, max: size?.[1] ?? s.maxBuildings, levels: s.levels }, undefined, focus);
const index = new BuildingIndex(osm.buildings);
const territories = before.flatMap((t, i) => (after[i] ? [{ ...t, geometry: after[i]!, buildings: countBuildings(index, after[i]!) }] : []));
for (const [i, t] of before.entries()) {
  const a = after[i];
  if (!a) { console.log(`${t.number} ${t.locality}: joined a neighbour`); continue; }
  const n = countBuildings(index, a);
  const moved = Math.abs(clean(toJsts(a)).getArea() - clean(toJsts(t.geometry)).getArea()) / clean(toJsts(t.geometry)).getArea();
  if (moved > 0.005 || n !== t.buildings)
    console.log(`${t.number} ${t.locality}: houses ${t.buildings} -> ${n}, area ${moved > 0 ? '±' : ''}${Math.round(moved * 100)}%, shape ${shapeScore(clean(toJsts(t.geometry))).toFixed(2)} -> ${shapeScore(clean(toJsts(a))).toFixed(2)}`);
}
writeFileSync(outFile, JSON.stringify({ ...project, territories }));
