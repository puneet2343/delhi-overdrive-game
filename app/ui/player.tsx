'use client';
/* The "player" card on the main menu: an optional name, and a plain question whether stats (including the IP address)
   may be kept. Shown until it is answered; opened again from the menu's foot to change the name or take it back. */
import { useState } from 'react';
import type { Profile } from '@/telemetry';

// keys typed in the name box stop here: the game listens on the window and would swallow the space bar
export function PlayerCard({ profile, onYes, onNo, onClose }: { profile: Profile | null; onYes: (name: string) => void; onNo: () => void; onClose?: () => void }) {
  const [name, setName] = useState(profile?.name ?? '');
  const on = !!profile?.ok;
  return (
    <form id="playercard" onSubmit={(e) => { e.preventDefault(); onYes(name); }}>
      <label htmlFor="pc-name">Your name <small>(optional)</small></label>
      <input id="pc-name" value={name} maxLength={24} autoComplete="nickname" placeholder="Player"
        onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()} onChange={(e) => setName(e.target.value)} />
      <p>
        {on ? 'Your play stats are on.' : 'May we save your play stats?'} The developer sees your <b>IP address, city, device</b> and what you
        do in the game (play time, vehicles, places, arrests, errors), to improve it. You can stop and delete this any time from “Player &amp; privacy”.
      </p>
      <div className="pc-btns">
        <button type="submit" className="btn primary">{on ? 'Save' : 'Yes, allow'}</button>
        <button type="button" className="btn" onClick={onNo}>{on ? 'Stop and delete my data' : 'No thanks'}</button>
        {onClose && <button type="button" className="linkbtn" onClick={onClose}>Close</button>}
      </div>
    </form>
  );
}
