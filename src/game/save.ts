/* Saved progress for "Continue": where you were, health, weapons and ammo, day or night, camera view.
   Kept in this browser only (localStorage). Saved every 15 s while playing, on pause, when the tab is hidden and when
   you quit to the menu. A vehicle you were in is not kept: you continue on foot beside where you left it. */

export interface SaveData {
  v: 1;
  at: number;          // Date.now() of the save
  x: number; z: number; y: number; h: number;
  hp: number;
  night: boolean;
  camMode: number;
  weapon: string | null;
  ammo: Record<string, number>;
  place: string;
  played: number;      // seconds played in total
}

const KEY = 'delhi-overdrive.save.v1';

export function loadSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as SaveData;
    if (s.v !== 1 || !Number.isFinite(s.x) || !Number.isFinite(s.z)) return null;
    return s;
  } catch { return null; }
}
export function writeSave(s: SaveData) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }
export function clearSave() { try { localStorage.removeItem(KEY); } catch { /* storage off */ } }

export function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
