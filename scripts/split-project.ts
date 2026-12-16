// Split a saved project's boundary again with its own settings and write the result as a new project file.
// Usage: npx tsx scripts/split-project.ts <project.json> <osm.json> <out.json>   (ANY_BORDER=1 turns the roads-only rule off)
import { readFileSync, writeFileSync } from 'node:fs';
import { autoSplit, suggestLocality, sweepOrder } from '../src/geo/core';
import { uid, type Area, type OsmData, type Project } from '../src/types';

const [projectFile, osmFile, outFile] = process.argv.slice(2);
const project: Project = JSON.parse(readFileSync(projectFile, 'utf8'));
const osm: OsmData = JSON.parse(readFileSync(osmFile, 'utf8'));
const b = project.boundary as unknown as Area | { geometry: Area };
const boundary = 'geometry' in b ? b.geometry : b;
// SIZE=min-max splits by houses instead of the project's own sizes, to try other sizes.
const size = process.env.SIZE?.split('-').map(Number);
const s = size ? { ...project.settings, sizeMode: 'houses' as const, minBuildings: size[0], maxBuildings: size[1], water: 'include' as const, evenBy: 'houses' as const } : project.settings;
console.time('split');
const res = autoSplit(boundary, osm, {
  min: s.minBuildings,
  max: s.maxBuildings,
  levels: s.levels,
  ...(s.sizeMode === 'count' && s.territoryCount ? { count: s.territoryCount } : {}),
  evenBy: s.evenBy,
  water: s.water,
  roadsOnly: !process.env.ANY_BORDER,
});
console.timeEnd('split');
const territories = sweepOrder(res).map((r, i) => ({
  id: uid(),
  number: String(i + 1),
  locality: suggestLocality(r.geometry, osm.places, 'en'),
  geometry: r.geometry,
  buildings: r.buildings,
}));
console.log(`territories ${territories.length}; houses ${territories.map((t) => t.buildings).join(' ')}`);
writeFileSync(outFile, JSON.stringify({ ...project, territories }));
