import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { PageProps } from '../App';
import { arrangeLandmarks } from '../card/arrange';
import { CARD_MAP, landmarkBox, mapMargin, renderCard } from '../card/render';
import { createMap, toLatLngs } from '../map';
import { MAX_LANDMARKS, type Landmark } from '../types';
import { byNumber } from './TerritoriesPage';
import { listenForNamingToken, openManager, outlines, sendWhenReady } from '../sync';
import { fetchNames, type FetchedNames } from '../namesFetch';
import { applyIncomingNames } from '../incomingNames';
import { autoLandmarks } from '../geo/landmarks';
import { fetchOsm } from '../geo/osm';
import { loadOsm, saveOsm } from '../store';

const ll = ([lon, lat]: [number, number]): L.LatLngTuple => [lat, lon];
const lonLat = (p: L.LatLng): [number, number] => [p.lng, p.lat];

export default function CardEditor({ project, update }: PageProps) {
  const ts = [...project.territories].sort(byNumber);
  const [current, setCurrent] = useState(ts[0]?.id ?? '');
  const t = ts.find((x) => x.id === current) ?? ts[0];
  const marks = t?.landmarks ?? [];
  const [naming, setNaming] = useState('');
  /** The congregation knows the area: send the outlines to the territory manager, which emails them a naming link. */
  async function sendForNaming() {
    const win = openManager();
    if (!win) return setNaming('The territory manager window was blocked. Allow pop-ups for this site and try again.');
    setNaming('Waiting for the territory manager (sign in there if it asks)…');
    // The naming link's token comes back once it is made, so "Get names" can fetch the congregation's names here.
    listenForNamingToken(win, (token) => update((p) => ({ ...p, settings: { ...p.settings, namingToken: token } })));
    try {
      await sendWhenReady(win, project.settings.congregation, outlines(ts, project.settings), project.settings.requestId);
      setNaming('Sent. In the territory manager window, press "Send naming link by email". Their names can then be fetched here with Get names.');
    } catch (e) {
      setNaming(e instanceof Error ? e.message : String(e));
    }
  }
  const [got, setGot] = useState<FetchedNames | null>(null);
  const [gotNote, setGotNote] = useState('');
  async function getNames() {
    setGot(null);
    setGotNote('Fetching the names…');
    try {
      const r = await fetchNames(project.settings.namingToken ?? '');
      setGot(r);
      setGotNote(r.names.length ? `${r.submitted} of ${r.total} territories submitted; ${r.names.length - r.submitted} more in draft.` : 'No names written yet.');
    } catch (e) {
      setGotNote(e instanceof Error ? e.message : String(e));
    }
  }
  function applyGot() {
    if (!got) return;
    let note = '';
    update((p) => {
      const r = applyIncomingNames(p, got.names);
      note = r.note;
      return r.project;
    }, true);
    setGot(null);
    setGotNote(note);
  }
  const mapEl = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const layer = useRef<L.LayerGroup>();

  const setMarks = (fn: (l: Landmark[]) => Landmark[], undoable = false) =>
    update((p) => ({ ...p, territories: p.territories.map((x) => (x.id === t.id ? { ...x, landmarks: fn(x.landmarks ?? []) } : x)) }), undoable);
  const [arranged, setArranged] = useState('');
  // A box still on its own spot was never placed: new from the naming link.
  const fresh = (l: Landmark) => !!l.text.trim() && l.box[0] === l.at[0] && l.box[1] === l.at[1];
  const unplaced = project.territories.filter((x) => x.landmarks?.some(fresh)).map((x) => x.id);
  /** Landmarks on the border of every card that has none yet; their boxes are then placed with "Place new boxes". */
  async function findLandmarks() {
    setArranged('Looking for landmarks on the borders…');
    try {
      let osm = await loadOsm();
      if (!osm) return setArranged('Download the map data on the Split page first.');
      if (!osm.pois) {
        setArranged('Downloading shops, hospitals and road names…');
        osm = await fetchOsm(osm.bbox, () => {});
        await saveOsm(osm);
      }
      const found = new Map(project.territories.filter((x) => !x.landmarks?.length).map((x) => [x.id, autoLandmarks(x.geometry, osm!)]));
      update((p) => ({ ...p, territories: p.territories.map((x) => (found.get(x.id)?.length ? { ...x, landmarks: found.get(x.id) } : x)) }), true);
      const n = [...found.values()].filter((l) => l.length).length;
      setArranged(`Added landmarks to ${n} of ${found.size} cards that had none. Press "Place new boxes" to put their labels beside the territory.`);
    } catch (e) {
      setArranged(`Could not find landmarks: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  /** Re-place the landmark boxes on these cards (only the unplaced ones with `onlyNew`); one Undo puts them all back. */
  function arrange(ids: string[], onlyNew = false) {
    let touching = 0;
    let cards = 0;
    const next = new Map<string, Landmark[]>();
    for (const x of project.territories) {
      if (!ids.includes(x.id) || !x.landmarks?.some((l) => l.text.trim())) continue;
      const r = arrangeLandmarks(x.geometry, x.landmarks, landmarkBox, CARD_MAP.w, CARD_MAP.h, mapMargin(x), onlyNew ? (l) => !fresh(l) : undefined);
      touching += r.touching;
      cards++;
      next.set(x.id, r.marks);
    }
    update((p) => ({ ...p, territories: p.territories.map((x) => (next.has(x.id) ? { ...x, landmarks: next.get(x.id) } : x)) }), true);
    setArranged(`Arranged ${cards} card${cards === 1 ? '' : 's'}.${touching ? ` ${touching} box${touching === 1 ? '' : 'es'} could not be kept off the territory; remove a landmark or drag it.` : ''}`);
  }
  // Map handlers are bound once per territory; they read the latest state from here.
  const latest = useRef({ marks, setMarks });
  latest.current = { marks, setMarks };

  // The map is shaped like the map on the card, so boxes land about where they print.
  useEffect(() => {
    if (!t) return;
    const m = createMap(mapEl.current!);
    const poly = L.polygon(toLatLngs(t.geometry) as L.LatLngExpression[][], { color: '#a5281b', weight: 3, fillOpacity: 0.2, interactive: false }).addTo(m);
    const size = m.getSize();
    m.fitBounds(poly.getBounds(), { padding: [size.x * mapMargin(t), size.y * mapMargin(t)] }); // same margin as the card map
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (latest.current.marks.length >= MAX_LANDMARKS) return;
      // Start the box a little outward from the middle of the territory, off the spot itself.
      const c = m.latLngToContainerPoint(poly.getBounds().getCenter());
      const p = m.latLngToContainerPoint(e.latlng);
      const box = m.containerPointToLatLng([p.x + (p.x < c.x ? -80 : 80), p.y + (p.y < c.y ? -45 : 45)]);
      latest.current.setMarks((l) => [...l, { text: '', at: lonLat(e.latlng), box: lonLat(box) }], true);
    });
    layer.current = L.layerGroup().addTo(m);
    return () => void m.remove();
  }, [t?.id, t?.geometry]);

  // Dots and boxes; both can be dragged.
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    marks.forEach((l, i) => {
      L.polyline([ll(l.at), ll(l.box)], { color: '#555', weight: 2, interactive: false }).addTo(g);
      const label = document.createElement('div');
      label.className = 'lm-box';
      label.textContent = l.text.trim() || `Landmark ${i + 1}`;
      const move = (key: 'at' | 'box') => (e: L.LeafletEvent) =>
        latest.current.setMarks((all) => all.map((x, j) => (j === i ? { ...x, [key]: lonLat((e.target as L.Marker).getLatLng()) } : x)), true);
      L.marker(ll(l.box), { draggable: true, icon: L.divIcon({ html: label, className: 'lm-icon', iconSize: undefined }) })
        .on('dragend', move('box'))
        .addTo(g);
      L.marker(ll(l.at), { draggable: true, icon: L.divIcon({ className: 'lm-dot', iconSize: [18, 18] }) })
        .on('dragend', move('at'))
        .addTo(g);
    });
  }, [marks, t?.id]);

  // Card preview, redrawn shortly after the last change.
  useEffect(() => {
    if (!t) return;
    let stale = false;
    const timer = setTimeout(() => {
      renderCard(t, project.settings).then((c) => {
        if (stale || !preview.current) return;
        c.className = 'card-preview';
        preview.current.replaceChildren(c);
      });
    }, 600);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [t, project.settings]);

  if (!t) return <div className="page">No territories yet.</div>;

  return (
    <div className="split-layout cards">
      <aside className="panel">
        <h2>Cards</h2>
        <div className="card-box">
          <p className="muted tiny">The congregation knows the area best. Send them all {ts.length} territories to name, with their junctions and landmarks; their names come back here.</p>
          <button className="btn" onClick={sendForNaming}>
            Send to the congregation for naming
          </button>
          {naming && (
            <p className="muted tiny" aria-live="polite">
              {naming}
            </p>
          )}
          {project.settings.namingToken && (
            <div className="row">
              <button className="btn" onClick={getNames}>
                Get names from the congregation
              </button>
              {got && got.names.length > 0 && (
                <button className="btn primary" onClick={applyGot}>
                  Apply {got.names.length}
                </button>
              )}
            </div>
          )}
          {gotNote && (
            <p className="muted tiny" aria-live="polite">
              {gotNote}
            </p>
          )}
        </div>
        <label className="field">
          <span>Territory</span>
          <select value={t.id} onChange={(e) => setCurrent(e.target.value)}>
            {ts.map((x) => (
              <option key={x.id} value={x.id}>
                {x.number} · {x.locality || 'Unnamed'}
                {x.landmarks?.length ? ` (${x.landmarks.length} landmarks)` : ''}
              </option>
            ))}
          </select>
        </label>
        <p className="muted tiny">
          Landmarks help people find their way without the map link: junctions, shops, temples, bus stops. Click the map to add one (up to{' '}
          {MAX_LANDMARKS}), then type its name. Drag the dot onto the spot, and the box to where the label should sit. Changes are saved as you go.
        </p>
        {marks.map((l, i) => (
          <div key={i} className="lm-row">
            <label className="field">
              <span>Landmark {i + 1}</span>
              <input
                value={l.text}
                placeholder="e.g. Pallithaazham Junction"
                autoFocus={!l.text && i === marks.length - 1}
                onChange={(e) => setMarks((all) => all.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              />
            </label>
            <button className="btn ghost" aria-label={`Remove landmark ${i + 1}`} onClick={() => setMarks((all) => all.filter((_, j) => j !== i), true)}>
              Remove
            </button>
          </div>
        ))}
        <button className="btn ghost" onClick={() => void findLandmarks()} title="Junctions, shops, hospitals and the like that sit on each border; cards that already have landmarks are left as they are">
          Find landmarks on the borders
        </button>
        {project.territories.some((x) => x.landmarks?.some((l) => l.text.trim())) && (
          <div className="toolbar small">
            {marks.some((l) => l.text.trim()) && (
              <button className="btn ghost" onClick={() => arrange([t.id])} title="Move this card's boxes beside the territory, apart from each other">
                Arrange boxes
              </button>
            )}
            <button className="btn ghost" onClick={() => arrange(project.territories.map((x) => x.id))} title="Arrange the boxes on every card">
              Arrange all cards
            </button>
            {unplaced.length > 0 && (
              <button className="btn" onClick={() => arrange(unplaced, true)} title="Place only the boxes still sitting on their spot; boxes you placed stay">
                Place {unplaced.length === 1 ? 'the new box' : `new boxes on ${unplaced.length} cards`}
              </button>
            )}
          </div>
        )}
        {arranged && (
          <p className="muted tiny" aria-live="polite">
            {arranged}
          </p>
        )}
        {!marks.length && <p className="muted">No landmarks on this card yet.</p>}
        {marks.length >= MAX_LANDMARKS && <p className="muted tiny">This card has the most landmarks it can hold.</p>}
        {marks.some((l) => !l.text.trim()) && <p className="warn">Boxes without a name are left off the printed card.</p>}
        <p className="muted tiny">
          QR codes: {project.territories.filter((x) => x.mapUrl).length} of {project.territories.length} territories open their own Google My Maps map.
          Add the links in the next step, QR links; the rest open the built-in map page.
        </p>
      </aside>
      <div className="preview-pane">
        <div ref={mapEl} className="map lm-map" />
        <h3>How the card will print</h3>
        <div ref={preview} className="preview-box">
          <p className="muted">Rendering…</p>
        </div>
      </div>
    </div>
  );
}
