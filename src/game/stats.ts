/* A one-way doorbell from the game to the player-stats code (src/telemetry.ts): the game says what happened, and knows
   nothing about where it goes. Does nothing until someone listens (the player agreed to stats). */
type Listener = (kind: string, detail: string) => void;
let listener: Listener | null = null;
export const onStat = (f: Listener | null) => { listener = f; };
export const stat = (kind: string, detail = '') => listener?.(kind, detail);
