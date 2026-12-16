// Can a publisher find every border on the ground? Prints, per territory, the share of its shared border
// that follows no road, railway, river or lake edge, and the share of its ground in tails or strips.
// Usage: npx tsx scripts/border-check.ts <project.json> <osm.json> [level]   (level: biggest road level that counts, default 2)
import { readFileSync } from 'node:fs';
import { borderReport } from '../src/geo/borders';
import type { Area, OsmData, Project } from '../src/types';

const [projectFile, osmFile, level = '2'] = process.argv.slice(2);
const project: Project = JSON.parse(readFileSync(projectFile, 'utf8'));
const osm: OsmData = JSON.parse(readFileSync(osmFile, 'utf8'));
const b = project.boundary as unknown as Area | { geometry: Area };
const outline = 'geometry' in b ? b.geometry : b;
const ts = [...project.territories].sort((x, y) => Number(x.number) - Number(y.number));
const { rows, gap } = borderReport(ts.map((t) => t.geometry), outline, osm, 15, 20, Number(level));
const OFF = 0.25, TAIL = 0.04;
const bad = rows.map((r, i) => ({ ...r, number: ts[i].number })).filter((r) => r.off > OFF || r.tail > TAIL);
for (const [i, r] of rows.entries())
  console.log(`${ts[i].number}\toff ${(r.off * 100).toFixed(0)}%\ttail ${(r.tail * 100).toFixed(1)}%\tshared ${Math.round(r.shared)} m${r.off > OFF || r.tail > TAIL ? '\tFLAG' : ''}`);
console.log(`flagged ${bad.length} of ${rows.length}: ${bad.map((r) => r.number).join(', ')}`);
console.log(`border off any road, rail or water: ${(rows.reduce((a, r) => a + r.off * r.shared, 0) / rows.reduce((a, r) => a + r.shared, 0) * 100).toFixed(0)}%; gap ${Math.round(gap)} m2`);
process.exitCode = bad.length ? 1 : 0;
