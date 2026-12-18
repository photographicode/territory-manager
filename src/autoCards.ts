// Card drawing for the draft job (scripts/auto-draft.ts), which opens /?auto-cards in a headless browser. Each card's
// landmark boxes are placed and the card drawn exactly as in the generator, and the picture is handed back to the job,
// which saves it. Nothing is stored or sent from here.
import { arrangeLandmarks } from './card/arrange';
import { CARD_MAP, landmarkBox, mapMargin, renderCard } from './card/render';
import { cardImages, outline, type SyncTerritory } from './sync';
import type { Settings, Territory } from './types';

export type DrawnCard = SyncTerritory & { image: string; thumb: string };

export async function drawCard(t: Territory, s: Settings): Promise<DrawnCard> {
  const placed = t.landmarks?.length ? { ...t, landmarks: arrangeLandmarks(t.geometry, t.landmarks, landmarkBox, CARD_MAP.w, CARD_MAP.h, mapMargin(t)).marks } : t;
  return { ...outline(placed, s), ...cardImages(await renderCard(placed, s)) };
}

export const expose = () => Object.assign(window, { tmDrawCard: drawCard });
