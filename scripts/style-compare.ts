// Splits the outline of a hand-drawn map automatically and compares the result with the hand-drawn
// territories: style numbers side by side, and how well each hand territory is matched (best IoU).
// Usage: npx tsx scripts/style-compare.ts <map.kml> <min> <max>   (needs the .osm.json from style-stats)
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { kml } from '@tmcw/togeojson';
import { autoSplit, BuildingIndex, toJsts, clean, union, toArea } from '../src/geo/core';
import type { Area, OsmData } from '../src/types';
import { styleOf, spread } from '../src/geo/style';

const [file, min = '150', max = '250'] = process.argv.slice(2);
const fc = kml(new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/xml') as unknown as Document);
const hand = fc.features.filter((f) => f.geometry && /Polygon/.test(f.geometry.type)).map((f) => toArea(clean(toJsts(f.geometry as Area))));
const osm: OsmData = JSON.parse(readFileSync(file.replace(/\.kml$/, '.osm.json'), 'utf8'));
const index = new BuildingIndex(osm.buildings);
// Hand-drawn territories rarely meet exactly, so their union has gaps along the owner's own borders,
// which pre-split the area for the splitter. CLOSE=<metres> closes gaps that narrow, like a real boundary.
const joined = union(hand.map((a) => toJsts(a)));
const close = +(process.env.CLOSE ?? 0) / 111320;
const boundary = toArea(clean(close ? joined.buffer(close, 2).buffer(-close, 2) : joined));
console.time('split');
const res = autoSplit(boundary, osm, { min: +min, max: +max, levels: [true, true, true, true] });
const straight = res.filter((r) => r.straightCut).length;
const auto = res.map((r) => r.geometry);
console.timeEnd('split');
const iou = hand.map((h) => {
  const g = toJsts(h);
  let best = 0;
  for (const a of auto) {
    const o = toJsts(a);
    if (!g.getEnvelopeInternal().intersects(o.getEnvelopeInternal())) continue;
    let i = 0;
    try {
      i = g.intersection(o).getArea();
    } catch {
      // shortcut: a pair JSTS cannot overlay (non-noded hand-drawn edges) counts as no overlap; fine for a study
    }
    best = Math.max(best, i / (g.getArea() + o.getArea() - i));
  }
  return best;
});
console.log(JSON.stringify({ hand: { n: hand.length, ...styleOf(hand, osm, index) }, auto: { n: auto.length, ...styleOf(auto, osm, index) }, iou: spread(iou), iouOver60: iou.filter((x) => x > 0.6).length, straight }, null, 1));
