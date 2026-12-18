import { describe, expect, it } from 'vitest';
import { areaKm2, squareOffAreas, handOutTails, BuildingIndex, toJsts, toArea, shapeScore } from '../src/geo/core';
import type { Area, OsmData } from '../src/types';

const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const osm = (water: Area[] = []): OsmData => ({ bbox: [0, 0, 1, 1], fetchedAt: '', lines: [], buildings: [], water, places: [] });
const opt = { min: 0, max: 1000, levels: [true, true, true, false] };

describe('squareOffAreas (owner review, Yelahanka 2026-12-17)', () => {
  it('joins a territory that sits inside another to it, whatever its size', () => {
    const outer = { type: 'Polygon', coordinates: [box(0, 0, 0.01, 0.01), box(0.004, 0.004, 0.006, 0.006)] } as Area;
    const inner = { type: 'Polygon', coordinates: [box(0.004, 0.004, 0.006, 0.006)] } as Area;
    const [a, b] = squareOffAreas([outer, inner], osm(), opt);
    expect(b).toBeNull();
    expect(areaKm2(a!)).toBeCloseTo(areaKm2({ type: 'Polygon', coordinates: [box(0, 0, 0.01, 0.01)] } as Area), 3);
  });

  it('gives a pond split between two territories whole to the one holding most of it', () => {
    const left = { type: 'Polygon', coordinates: [box(0, 0, 0.01, 0.01)] } as Area;
    const right = { type: 'Polygon', coordinates: [box(0.01, 0, 0.02, 0.01)] } as Area;
    // About 1 ha, three quarters in the left territory.
    const pond = { type: 'Polygon', coordinates: [box(0.0094, 0.0045, 0.0102, 0.0055)] } as Area;
    const [a, b] = squareOffAreas([left, right], osm([pond]), opt);
    expect(areaKm2(a!)).toBeGreaterThan(areaKm2(left));
    expect(areaKm2(b!)).toBeLessThan(areaKm2(right));
    expect(areaKm2(a!) + areaKm2(b!)).toBeCloseTo(areaKm2(left) + areaKm2(right), 4);
  });
});

describe('handOutTails (owner review, Yelahanka 2026-12-18)', () => {
  it('gives a thin tail running along a neighbour to that neighbour and leaves good shapes alone', () => {
    const a = { type: 'Polygon', coordinates: [[[0, 0], [0.008, 0], [0.008, -0.0004], [0.016, -0.0004], [0.016, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]] } as Area;
    const b = { type: 'Polygon', coordinates: [box(0.01, 0, 0.02, 0.01)] } as Area;
    const c = { type: 'Polygon', coordinates: [box(0, 0.01, 0.01, 0.02)] } as Area;
    const index = new BuildingIndex([]);
    const [na, nb, nc] = handOutTails([a, b, c].map((g) => ({ g: toJsts(g), n: 0 })), index);
    // Most of the strip leaves (the stub under the territory itself is not a tail), and the shape gets better.
    expect(areaKm2(a) - areaKm2(toArea(na.g))).toBeGreaterThan(0.025);
    expect(shapeScore(na.g)).toBeGreaterThan(shapeScore(toJsts(a)));
    expect(areaKm2(toArea(nb.g))).toBeGreaterThan(areaKm2(b));
    expect(areaKm2(toArea(nc.g))).toBeCloseTo(areaKm2(c), 6);
  });
});
