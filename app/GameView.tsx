'use client';

import { useEffect, useRef, useState } from 'react';
import type { Game } from '@/game/game';

export default function GameView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [status, setStatus] = useState('Loading Delhi…');
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // keep the game's files on this computer after the first visit (public/sw.js): later starts skip the download
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    let disposed = false;
    (async () => {
      try {
        const { Game } = await import('@/game/game');
        if (disposed || !canvasRef.current) return;
        const game = new Game(canvasRef.current);
        gameRef.current = game;
        await game.init(setStatus);
        if (!disposed) { setReady(true); game.attract(); }
      } catch (e) {
        console.error(e);
        setError('Could not start the game. Please use a browser with WebGL (Chrome, Edge, Safari, Firefox).');
      }
    })();
    return () => { disposed = true; gameRef.current?.dispose(); };
  }, []);

  const play = () => {
    setPlaying(true);
    gameRef.current?.start();
  };

  return (
    <>
      <canvas id="game" ref={canvasRef} />

      <div id="hud" className={playing ? '' : 'hidden'}>
        <div id="topbar">
          <div id="place">Sansad Bhavan</div>
          <div id="stars" />
          <div id="copcall" />
          <div id="mute" className="hidden" title="Sound off (M)">🔇</div>
        </div>
        <div id="toast" />
        <div id="speedo"><span id="speed">0</span><small>km/h</small><div id="vehname">On foot</div></div>
        <canvas id="minimap" width={180} height={180} />
        <div id="hint" />
        <div id="banner" />
      </div>

      <div id="touch" className="hidden">
        <div id="stick"><div id="knob" /></div>
        <div id="tbtns">
          <button data-k="cam" className="tb small" style={{ gridArea: 'cam' }}>CAM</button>
          <button data-k="wpn" className="tb foot" style={{ gridArea: 'wpn' }}>WEAPON</button>
          <button data-k="aim" className="tb foot" style={{ gridArea: 'aim' }}>AIM</button>
          <button data-k="run" className="tb foot" style={{ gridArea: 'run' }}>RUN</button>
          <button data-k="fire" className="tb foot fire" style={{ gridArea: 'fire' }}>FIRE</button>
          <button data-k="horn" className="tb car" style={{ gridArea: 'horn' }}>HORN</button>
          <button data-k="brake" className="tb car brake" style={{ gridArea: 'brake' }}>BRAKE</button>
          <button data-k="brake" className="tb heli brake" style={{ gridArea: 'brake' }}>UP</button>
          <button data-k="run" className="tb heli" style={{ gridArea: 'down' }}>DOWN</button>
          <button data-k="enter" className="tb big" style={{ gridArea: 'enter' }}>ENTER</button>
        </div>
      </div>

      {!playing && (
        <div id="start" className={ready ? 'live' : ''}>
          <div className="hero">
            <div className="kicker">NEW DELHI · OPEN WORLD</div>
            <h1>DELHI<br /><span>OVERDRIVE</span></h1>
            <p className="tag">Sansad Bhavan · Connaught Place · Shivaji Flyover</p>
            {error ? <div id="loading">{error}</div> : !ready ? (
              <div id="loading"><div className="lbar"><i /></div>{status}</div>
            ) : (
              <button id="play" onClick={play}>PRESS TO PLAY</button>
            )}
          </div>
          <div className="controls">
            <div className="col"><h3>ON FOOT</h3>
              <p><kbd>W A S D</kbd>Move</p><p><kbd>SHIFT</kbd>Sprint</p><p><kbd>ALT</kbd>Walk (hold)</p><p><kbd>MOUSE</kbd>Look around</p>
              <p><kbd>E</kbd>Get in a vehicle</p><p><kbd>Y</kbd>Play as a passer-by</p>
            </div>
            <div className="col"><h3>DRIVING</h3>
              <p><kbd>W / S</kbd>Gas / brake, reverse</p><p><kbd>A / D</kbd>Steer</p><p><kbd>SPACE</kbd>Handbrake · drift</p><p><kbd>H</kbd>Horn · <kbd>V</kbd>Look back</p>
              <p><kbd>L</kbd>Lights · <kbd>Z X B</kbd>Indicators</p><p><kbd>O / I</kbd>Doors</p>
            </div>
            <div className="col"><h3>WEAPONS</h3>
              <p><kbd>T / TAB</kbd>Weapon wheel (hold)</p><p><kbd>1 – 9</kbd>Quick pick</p><p><kbd>0 / Q</kbd>Fists / next · scroll</p><p><kbd>RIGHT MB</kbd>Aim · scroll = zoom</p><p><kbd>LEFT MB</kbd>Shoot · <kbd>R</kbd>Reload</p><p><kbd>5 5</kbd>Sticky bomb · <kbd>K</kbd>Boom</p>
            </div>
            <div className="col"><h3>HELICOPTER</h3>
              <p><kbd>SPACE</kbd>Climb · <kbd>SHIFT</kbd>Down</p><p><kbd>W / S</kbd>Forward / back</p><p><kbd>A / D</kbd>Turn</p><p><kbd>E</kbd>Jump out (parachute)</p>
            </div>
            <div className="col"><h3>GAME</h3>
              <p><kbd>C</kbd>Camera view</p><p><kbd>N</kbd>Day / night</p><p><kbd>G</kbd>Show / hide guide</p><p><kbd>M</kbd>Sound · <kbd>F3</kbd>FPS</p><p><kbd>ESC</kbd>Pause</p>
            </div>
          </div>
        </div>
      )}

      <div id="pause" className="hidden">
        <div className="card">
          <h2>Paused</h2>
          <button id="resume" onClick={() => gameRef.current?.setPaused(false)}>RESUME</button>
        </div>
      </div>

      <div id="credit">Map data © OpenStreetMap contributors (ODbL)</div>
    </>
  );
}
