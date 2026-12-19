import { describe, expect, it } from 'vitest';
import { parseWorkspace, type OpenedWorkspace } from '../src/handoff';
import { projectFor as open } from '../src/workspaceOpen';
import { applyNames } from '../src/names';
import { defaultSettings, type Project, type Territory } from '../src/types';

// Landmark boxes are placed by measuring text in a browser; here they stay on their spots.
const projectFor = (w: OpenedWorkspace, kept?: Project) => open(w, kept, (p, n) => applyNames(p, n));
const SITE = 'https://territory.congregationassistant.com';
// With My Maps links, as the job's cards have once the map runner made them (an empty link becomes the viewer link).
const MAP = 'https://www.google.com/maps/d/viewer?mid=abcdefghijk';
const WS = '0b0c7e3e-1111-4a2b-9c3d-123456789abc';
const square = (x: number) => ({ type: 'Polygon' as const, coordinates: [[[x, 0], [x + 0.01, 0], [x + 0.01, 0.01], [x, 0.01], [x, 0]]] });
const opened = (over: Partial<OpenedWorkspace> = {}): OpenedWorkspace => ({
  workspace: WS,
  name: 'Hillside',
  state: 'owner',
  key: 'a'.repeat(64),
  territories: [
    { number: '1', name: 'North Hill', mapUrl: MAP + '1', boundary: square(0), points: [{ name: 'Temple junction', lng: 0.005, lat: 0 }], comment: '', ok: true },
    { number: '2', name: 'Territory 2', mapUrl: MAP + '2', boundary: square(0.01), points: [], comment: 'Use the main road as the border', ok: false },
  ],
  ...over,
});

describe('opening a workspace in the generator', () => {
  it('accepts only the territory site and a well-formed workspace', () => {
    const data = { type: 'tm-workspace', ...opened() };
    expect(parseWorkspace({ origin: SITE, data })?.territories).toHaveLength(2);
    expect(parseWorkspace({ origin: 'https://evil.example', data })).toBeNull();
    expect(parseWorkspace({ origin: SITE, data: { ...data, key: 'short' } })).toBeNull();
    expect(parseWorkspace({ origin: SITE, data: { ...data, workspace: 'not-a-uuid' } })).toBeNull();
    // A territory without a readable outline is left out; a non-https map link is dropped.
    const bad = { ...data, territories: [...data.territories, { number: '3', boundary: { type: 'Point', coordinates: [0, 0] } }] };
    expect(parseWorkspace({ origin: SITE, data: bad })?.territories).toHaveLength(2);
    const link = { ...data, territories: [{ ...data.territories[0], mapUrl: 'javascript:alert(1)' }] };
    expect(parseWorkspace({ origin: SITE, data: link })?.territories[0].mapUrl).toBe('');
    expect(parseWorkspace({ origin: SITE, data })?.territories[0].mapUrl).toBe(MAP + '1');
  });

  it('builds a fresh project from the workspace with default settings, and pushes nothing back', () => {
    const r = projectFor(opened(), undefined);
    const p = r.project;
    expect(p.settings.pushKey).toBe('a'.repeat(64));
    expect(p.settings.workspaceId).toBe(WS);
    expect(p.settings.footerText).toBe(defaultSettings().footerText);
    expect(p.territories.map((t) => t.locality)).toEqual(['North Hill', '']);
    expect(p.territories[0].landmarks?.[0].text).toBe('Temple junction');
    expect(p.territories[1].review).toEqual({ comment: 'Use the main road as the border', ok: false });
    // Territory 2 has a placeholder name: its card already reads "Territory 2" in the workspace, so it matches too.
    expect(r.pushed).toEqual(['1', '2']);
    expect(r.note).toContain('1 card has a comment');
  });

  it("uses this device's own project for the workspace when the numbers match, keeping its card settings", () => {
    const own = projectFor(opened(), undefined).project;
    const kept: Project = { ...own, settings: { ...own.settings, footerText: 'Own wording', pushKey: 'old' } };
    const r = projectFor(opened({ key: 'b'.repeat(64) }), kept);
    expect(r.project.settings.footerText).toBe('Own wording');
    expect(r.project.settings.pushKey).toBe('b'.repeat(64));
    // Other numbers in the workspace: built fresh instead.
    const other = projectFor(opened({ territories: [opened().territories[0]] }), kept);
    expect(other.project.settings.footerText).toBe(defaultSettings().footerText);
    expect(other.note).toContain('other territory numbers');
  });

  it('pushes a card that differs from the workspace', () => {
    const own = projectFor(opened(), undefined).project;
    const edited: Project = { ...own, territories: own.territories.map((t): Territory => (t.number === '1' ? { ...t, geometry: square(0.5) } : t)) };
    expect(projectFor(opened(), edited).pushed).toEqual(['2']);
  });

  it("takes the workspace's names and landmarks onto this device's project (the admin may have fixed them)", () => {
    const own = projectFor(opened(), undefined).project;
    const old: Project = { ...own, territories: own.territories.map((t): Territory => (t.number === '1' ? { ...t, locality: 'Old name', landmarks: [] } : t)) };
    const fixed = opened({ territories: [{ ...opened().territories[0], name: 'Hospital Road', points: [{ name: 'Clock tower', lng: 0.004, lat: 0 }] }, opened().territories[1]] });
    const t1 = projectFor(fixed, old).project.territories[0];
    expect(t1.locality).toBe('Hospital Road');
    expect(t1.landmarks?.map((l) => l.text)).toEqual(['Clock tower']);
    // Its picture still shows the old name: the workspace says so, and it is pushed again.
    const stale = opened({ territories: [{ ...opened().territories[0], stale: true }, opened().territories[1]] });
    expect(projectFor(stale, projectFor(opened(), undefined).project).pushed).toEqual(['2']);
    // Without this device's project the card settings are the defaults: the stale card waits for Redraw.
    const fresh = projectFor(stale, undefined);
    expect(fresh.pushed).toEqual(['1', '2']);
    expect(fresh.held).toEqual(['1']);
    expect(fresh.note).toContain('press Redraw');
  });
});
