import { describe, expect, it } from 'vitest';
import { changed, fingerprint, goneNumbers } from '../src/autoPush';
import { defaultSettings, type Project, type Territory } from '../src/types';

const t = (number: string, locality = 'Hill'): Territory =>
  ({ id: number, number, locality, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, buildings: 0, landmarks: [] }) as unknown as Territory;
const project = (ts: Territory[], pushKey = 'k'.repeat(64)): Project => ({ settings: { ...defaultSettings(), pushKey }, territories: ts }) as unknown as Project;

describe('auto-push', () => {
  it('fingerprint follows card content, not keys or tokens', () => {
    const s = defaultSettings();
    const a = fingerprint(t('1'), s);
    expect(fingerprint(t('1'), { ...s, pushKey: 'x', namingToken: 'y', requestId: 'z' })).toBe(a);
    expect(fingerprint(t('1', 'Other'), s)).not.toBe(a);
    expect(fingerprint({ ...t('1'), landmarks: [{ text: 'Tower', at: [0.5, 0], box: [0.5, 0] }] } as Territory, s)).not.toBe(a);
    expect(fingerprint({ ...t('1'), mapUrl: 'https://www.google.com/maps/d/viewer?mid=abc' } as Territory, s)).not.toBe(a);
  });
  it('lists only cards that changed since the last push with this key', () => {
    const p = project([t('1'), t('2')]);
    const fps = Object.fromEntries(p.territories.map((x) => [x.number, fingerprint(x, p.settings)]));
    expect(changed(p, { key: p.settings.pushKey!, fps })).toEqual([]);
    const edited = project([t('1', 'Renamed'), t('2')]);
    expect(changed(edited, { key: p.settings.pushKey!, fps }).map((x) => x.number)).toEqual(['1']);
    expect(changed(p, { key: 'other', fps }).length).toBe(2); // a new key pushes everything
    expect(changed(p, undefined).length).toBe(2);
  });
});

describe('goneNumbers', () => {
  it('lists only numbers pushed before that the project no longer has', () => {
    const p = { territories: [{ number: '1' }, { number: '3' }] } as never;
    expect(goneNumbers(p, { '1': 'a', '2': 'b', '3': 'c', '32': 'd' })).toEqual(['2', '32']);
    expect(goneNumbers(p, {})).toEqual([]);
  });
});
