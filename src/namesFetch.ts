// Fetches the names a congregation wrote on its naming link, straight from the territory site's database, using the
// link's token (the same access the congregation's own page has). The token comes back from the territory manager
// window after "Send for naming" or "Save and send for review", so nothing has to be pushed from Requests.
import { normalizeNames, type NamedTerritory } from './handoff';

export const SUPABASE = 'https://ejosykrxjvwrhxfnputo.supabase.co';
// Public (publishable) key of the territory site; every call is a checked database function.
export const KEY = 'sb_publishable_-WylxZpXTD06syk3LPGpWg_SfSf5K7C';
export const isNamingToken = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t);

export interface FetchedNames {
  names: NamedTerritory[];
  submitted: number;
  total: number;
}
/** Only what the congregation wrote: entries with a locality or landmarks; submitted and draft counts for the note. */
export async function fetchNames(token: string): Promise<FetchedNames> {
  if (!isNamingToken(token)) throw new Error('No naming link is linked to this project. Send for naming first.');
  const r = await fetch(`${SUPABASE}/rest/v1/rpc/territory_naming_get`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
  });
  if (!r.ok) throw new Error(r.status === 400 ? 'The naming link is no longer valid. Send for naming again.' : `The territory site did not answer (${r.status}). Try again.`);
  const d = (await r.json()) as { territories?: unknown[]; entries?: { locality?: string; points?: unknown[]; submitted?: boolean }[] };
  const entries = (d.entries ?? []).filter((e) => e.locality?.trim() || e.points?.length);
  // Same checks as names sent by the dashboard.
  const names = normalizeNames(entries) ?? [];
  return { names, submitted: entries.filter((e) => e.submitted).length, total: d.territories?.length ?? 0 };
}
