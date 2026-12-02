import { describe, expect, it } from 'vitest';
import { IMPORT, LINKS, parseImport, parseLinks } from '../src/handoff';

const bytes = () => new TextEncoder().encode('<kml></kml>').buffer as ArrayBuffer;
const msg = (origin: string, data: unknown) => ({ origin, data });

describe('dashboard handoff', () => {
  it('accepts a KML from the territory site', () => {
    const got = parseImport(msg('https://territory.congregationassistant.com', { type: IMPORT, name: 'folder/sub/aroor.kml', congregation: ' Aroor ', bytes: bytes() }));
    expect(got?.file.name).toBe('aroor.kml');
    expect(got?.congregation).toBe('Aroor');
  });
  it('rejects other origins, other types and bad files', () => {
    const good = { type: IMPORT, name: 'a.kml', congregation: '', bytes: bytes() };
    expect(parseImport(msg('https://evil.example', good))).toBeNull();
    expect(parseImport(msg('https://territory.congregationassistant.com', { ...good, type: 'other' }))).toBeNull();
    expect(parseImport(msg('https://territory.congregationassistant.com', { ...good, name: 'a.exe' }))).toBeNull();
    expect(parseImport(msg('https://territory.congregationassistant.com', { ...good, bytes: new ArrayBuffer(0) }))).toBeNull();
    expect(parseImport(msg('https://territory.congregationassistant.com', { ...good, bytes: 'text' }))).toBeNull();
  });
});

describe('map links handoff', () => {
  const site = 'https://territory.congregationassistant.com';
  const good = 'https://www.google.com/maps/d/viewer?mid=1AbC_def-GHIjk';
  it('accepts My Maps viewer links by number', () => {
    expect(parseLinks(msg(site, { type: LINKS, links: [{ number: ' 4 ', mapUrl: good }] }))).toEqual([{ number: '4', mapUrl: good }]);
  });
  it('drops other links and refuses other origins', () => {
    expect(parseLinks(msg(site, { type: LINKS, links: [{ number: '4', mapUrl: 'https://evil.example/x' }, { number: '', mapUrl: good }] }))).toEqual([]);
    expect(parseLinks(msg('https://evil.example', { type: LINKS, links: [{ number: '4', mapUrl: good }] }))).toBeNull();
    expect(parseLinks(msg(site, { type: 'other', links: [] }))).toBeNull();
  });
});
