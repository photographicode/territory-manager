// Owner's rule (2026-12-16): a publisher must find every border on the ground, so borders run only along
// roads, railways, rivers and lake edges. These tests keep that true for every split from now on.
import { describe, expect, it } from 'vitest';
import { autoSplit } from '../src/geo/core';
import { borderReport } from '../src/geo/borders';
import type { Area, OsmData } from '../src/types';

const square: Area = { type: 'Polygon', coordinates: [[[76.3, 9.88], [76.31, 9.88], [76.31, 9.89], [76.3, 9.89], [76.3, 9.88]]] };
const houses = (n: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) out.push([76.3 + (x + 0.5) * (0.01 / n), 9.88 + (y + 0.5) * (0.01 / n)]);
  return out;
};
const osmOf = (lines: OsmData['lines'], buildings: [number, number][]): OsmData => ({ bbox: [76.3, 9.88, 76.31, 9.89], fetchedAt: '', lines, water: [], buildings, places: [] });

describe('borders only along roads', () => {
  it('keeps an area no road crosses whole, with no straight cut', () => {
    const osm = osmOf([], houses(30));
    const res = autoSplit(square, osm, { min: 100, max: 200, levels: [true, true, true, true], count: 4 });
    expect(res).toHaveLength(1);
    expect(res.some((r) => r.straightCut)).toBe(false);
  });
  it('cuts along the roads there are, and every shared border follows one', () => {
    // A cross of two local roads: four blocks of 225 houses each.
    const lines: OsmData['lines'] = [
      { level: 2, coords: [[76.3, 9.885], [76.31, 9.885]] },
      { level: 2, coords: [[76.305, 9.88], [76.305, 9.89]] },
    ];
    const osm = osmOf(lines, houses(30));
    const res = autoSplit(square, osm, { min: 150, max: 300, levels: [true, true, true, true], count: 4 });
    expect(res).toHaveLength(4);
    const { rows, gap } = borderReport(res.map((r) => r.geometry), square, osm);
    for (const r of rows) expect(r.off).toBeLessThan(0.05);
    expect(gap).toBeLessThan(1);
  });
  it('the old way (roadsOnly off) still falls back to a straight cut', () => {
    const res = autoSplit(square, osmOf([], houses(30)), { min: 100, max: 200, levels: [true, true, true, true], count: 4, roadsOnly: false });
    expect(res.length).toBeGreaterThan(1);
    expect(res.some((r) => r.straightCut)).toBe(true);
  });
});

describe('border report', () => {
  it('finds a border that follows no road', () => {
    const halves: Area[] = [
      { type: 'Polygon', coordinates: [[[76.3, 9.88], [76.305, 9.88], [76.305, 9.89], [76.3, 9.89], [76.3, 9.88]]] },
      { type: 'Polygon', coordinates: [[[76.305, 9.88], [76.31, 9.88], [76.31, 9.89], [76.305, 9.89], [76.305, 9.88]]] },
    ];
    const none = borderReport(halves, square, osmOf([], []));
    expect(none.rows[0].off).toBeGreaterThan(0.95);
    const road = borderReport(halves, square, osmOf([{ level: 2, coords: [[76.305, 9.87], [76.305, 9.9]] }], []));
    expect(road.rows[0].off).toBeLessThan(0.05);
  });
});
