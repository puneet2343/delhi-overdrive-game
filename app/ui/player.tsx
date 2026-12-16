'use client';
/* The "player" card on the main menu: an optional name, and the question whether play stats (including the IP address)
   may be kept; the linked Privacy Policy lists them. The game starts only after "Let’s start", and the card says so. Opened again from the menu's foot to change
   the name, or to stop and delete everything (the game then asks again before playing). */
import { useRef, useState } from 'react';
import type { Profile } from '@/telemetry';
import { useMenuNav } from './nav';

// keys typed in the name box stop here: the game listens on the window and would swallow the space bar
export function PlayerCard({ profile, onYes, onStop, onClose }: { profile: Profile | null; onYes: (name: string) => void; onStop: () => void; onClose?: () => void }) {
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(profile?.name ?? '');
  const on = !!profile?.ok;
  useMenuNav(ref, onClose ?? null);
  return (
    <form id="playercard" ref={ref} className={on ? '' : 'must'} onSubmit={(e) => { e.preventDefault(); onYes(name); }}>
      {/* the title takes the focus, not the button: a key held from skipping the intro must not press it by itself */}
      <h2 data-nav tabIndex={-1}>{on ? 'Your play stats are on' : 'Allow play stats to start playing'}</h2>
      <label htmlFor="pc-name">Your name <small>(optional)</small></label>
      <input id="pc-name" value={name} maxLength={24} autoComplete="nickname" placeholder="Player"
        onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()} onChange={(e) => setName(e.target.value)} />
      <p>Welcome to Delhi Overdrive! <b>Enjoy the game and give us your feedback.</b></p>
      <div className="pc-btns">
        <button data-nav type="submit" className="btn primary">{on ? 'Save' : 'Let’s start'}</button>
        {on && <button data-nav type="button" className="btn" onClick={onStop}>Stop and delete my data</button>}
        {onClose && <button data-nav type="button" className="linkbtn" onClick={onClose}>Close</button>}
      </div>
      {/* this link is how players learn that the IP address is saved: keep it, and keep app/(site)/privacy true */}
      <p className="pc-legal">{on ? 'What we save: ' : 'By pressing “Let’s start” you accept our '}<a className="linkbtn" href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
    </form>
  );
}