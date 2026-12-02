import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchNames, isNamingToken } from '../src/namesFetch';

const token = 'a'.repeat(64);
afterEach(() => vi.unstubAllGlobals());

describe('names from the naming link', () => {
  it('accepts only a 64-hex token', () => {
    expect(isNamingToken(token)).toBe(true);
    expect(isNamingToken('A'.repeat(64))).toBe(false);
    expect(isNamingToken('a'.repeat(63))).toBe(false);
    expect(isNamingToken(undefined)).toBe(false);
  });
  it('keeps written entries, counts submitted ones, checks landmarks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      territories: [{}, {}, {}],
      entries: [
        { number: '1', locality: ' Hill Top ', points: [{ name: 'Tower', lng: 1, lat: 2 }, { name: 'Bad', lng: 'x', lat: 2 }], submitted: true },
        { number: '2', locality: 'River', points: [], submitted: false },
        { number: '3', locality: '', points: [], submitted: false },
      ],
    }))));
    const r = await fetchNames(token);
    expect(r.total).toBe(3);
    expect(r.submitted).toBe(1);
    expect(r.names).toEqual([
      { number: '1', locality: 'Hill Top', points: [{ name: 'Tower', lng: 1, lat: 2 }] },
      { number: '2', locality: 'River', points: [] },
    ]);
  });
  it('refuses without a token and reports a dead link', async () => {
    await expect(fetchNames('')).rejects.toThrow(/Send for naming first/);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 400 })));
    await expect(fetchNames(token)).rejects.toThrow(/no longer valid/);
  });
});
