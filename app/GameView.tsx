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
    let disposed = false;
    (async () => {
      try {
        const { Game } = await import('@/game/game');
        if (disposed || !canvasRef.current) return;
        const game = new Game(canvasRef.current);
        gameRef.current = game;
        await game.init(setStatus);
        if (!disposed) setReady(true);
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
          <div id="place">Kartavya Path</div>
          <div id="stars" />
        </div>
        <div id="speedo"><span id="speed">0</span><small>km/h</small><div id="vehname">On foot</div></div>
        <canvas id="minimap" width={180} height={180} />
        <div id="hint" />
        <div id="banner" />
      </div>

      <div id="touch" className="hidden">
        <div id="stick"><div id="knob" /></div>
        <div id="tbtns">
          <button data-k="enter" className="tb big">ENTER</button>
          <button data-k="brake" className="tb">BRAKE</button>
          <button data-k="run" className="tb">RUN</button>
          <button data-k="horn" className="tb">HORN</button>
          <button data-k="cam" className="tb small">CAM</button>
        </div>
      </div>

      {!playing && (
        <div id="start">
          <div className="card">
            <h1>Delhi <span>Overdrive</span></h1>
            <p className="tag">Connaught Place · India Gate · New Delhi</p>
            {error ? <div id="loading">{error}</div> : !ready ? <div id="loading">{status}</div> : (
              <button id="play" onClick={play}>PLAY</button>
            )}
            <div className="keys">
              <div><b>W A S D</b> / arrows — walk · drive</div>
              <div><b>E</b> — get in / out of a vehicle</div>
              <div><b>1</b> pistol · <b>2</b> AK-47 · <b>3</b> sniper · <b>4</b> RPG · <b>0</b> fists · <b>Q</b> next</div>
              <div><b>Left click</b> shoot · <b>Right click</b> aim/zoom · <b>R</b> reload</div>
              <div><b>Shift</b> run · <b>Space</b> brake · <b>H</b> horn</div>
              <div><b>C</b> camera · <b>M</b> sound · <b>G</b> guide · <b>Esc</b> pause · click to look with the mouse</div>
              <div>Phones: left stick + buttons</div>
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
