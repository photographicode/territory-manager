// Owner (2026-12-17): automatic landmarks must sit STRICTLY on the territory's border, never inside or outside.
import { describe, expect, it } from 'vitest';
import { autoLandmarks, ON_BORDER_M } from '../src/geo/landmarks';
import type { Area, OsmData } from '../src/types';

// About 1.1 km square; 0.0001° is about 11 m.
const square: Area = { type: 'Polygon', coordinates: [[[76.3, 9.88], [76.31, 9.88], [76.31, 9.89], [76.3, 9.89], [76.3, 9.88]]] };
const osm = (extra: Partial<OsmData>): OsmData => ({ bbox: [76.29, 9.87, 76.32, 9.9], fetchedAt: '', lines: [], water: [], buildings: [], places: [], ...extra });

describe('automatic landmarks', () => {
  it('keeps places on the border and leaves out those inside or outside', () => {
    const lm = autoLandmarks(
      square,
      osm({
        pois: [
          { name: 'City Hospital', kind: 'hospital', at: [76.305, 9.8801] }, // ~11 m off the south edge
          { name: 'Inside School', kind: 'school', at: [76.305, 9.885] }, // middle
          { name: 'Outside Temple', kind: 'place_of_worship', at: [76.305, 9.8785] }, // ~165 m outside
        ],
      }),
    );
    expect(lm.map((l) => l.text)).toEqual(['City Hospital']);
  });
  it('names a junction of two named roads on the border, and every pick is within reach of it', () => {
    const lines: OsmData['lines'] = [
      { level: 1, name: 'Main Road', coords: [[76.29, 9.88], [76.3, 9.88], [76.32, 9.88]] },
      { level: 2, name: 'Temple Road', coords: [[76.3, 9.87], [76.3, 9.88], [76.3, 9.9]] },
      { level: 2, name: 'Inner Lane', coords: [[76.305, 9.885], [76.306, 9.885]] },
    ];
    const lm = autoLandmarks(square, osm({ lines }));
    expect(lm.map((l) => l.text)).toEqual(['Main Road / Temple Road']);
    for (const l of lm) {
      const [x, y] = l.at;
      const d = Math.min(Math.abs(x - 76.3), Math.abs(x - 76.31), Math.abs(y - 9.88), Math.abs(y - 9.89)) * 111000;
      expect(d).toBeLessThanOrEqual(ON_BORDER_M);
    }
  });
});
