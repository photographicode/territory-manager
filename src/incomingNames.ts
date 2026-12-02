// Applies the names a congregation wrote (localities and landmarks, by territory number) to the project.
// Used when the territory dashboard sends them and when the generator fetches them itself from the naming link.
import { applyNames } from './names';
import { arrangeLandmarks } from './card/arrange';
import { CARD_MAP, landmarkBox, mapMargin } from './card/render';
import type { NamedTerritory } from './handoff';
import type { Landmark, Project } from './types';

/** The project with the names applied, and a note for the owner. New landmark boxes are placed beside the territory. */
export function applyIncomingNames(p: Project, names: NamedTerritory[]): { project: Project; note: string } {
  const r = applyNames(p, names);
  // New landmarks start with their box on the spot: place those beside the territory, keep the others where they are.
  const fresh = (l: Landmark) => l.box[0] === l.at[0] && l.box[1] === l.at[1];
  let arranged = 0;
  const territories = r.project.territories.map((t) => {
    if (!t.landmarks?.some((l) => l.text.trim() && fresh(l))) return t;
    arranged++;
    return { ...t, landmarks: arrangeLandmarks(t.geometry, t.landmarks, landmarkBox, CARD_MAP.w, CARD_MAP.h, mapMargin(t), (l) => !fresh(l)).marks };
  });
  const note = `${r.named} territories named, ${r.marks} landmarks added.${r.missing.length ? ` No territory numbered ${r.missing.slice(0, 10).join(', ')}.` : ''}${arranged ? ` New landmark boxes placed on ${arranged} card${arranged === 1 ? '' : 's'}; boxes you placed are unchanged.` : ''}`;
  return { project: { ...r.project, territories }, note };
}
