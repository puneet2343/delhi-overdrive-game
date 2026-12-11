// Writes public/assets/manifest.json: the size in bytes of every file the game downloads at start (map data,
// textures, sky, models). The loading screen measures real progress against it (src/game/progress.ts).
// Runs before every `npm run build` (package.json "prebuild"); run by hand after changing assets.
import fs from 'node:fs';
import path from 'node:path';
const pub = path.resolve('public');
const files = {};
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (!/manifest\.json$|CREDITS\.txt$|\.(mp4|webm|webp|avif|jpg|png|svg)$/i.test(e.name) || /assets[\\/](tex|sky)[\\/]/.test(f)) files['/' + path.relative(pub, f).split(path.sep).join('/')] = fs.statSync(f).size;
  }
};
for (const f of ['map.json', 'estate.json']) if (fs.existsSync(path.join(pub, f))) files['/' + f] = fs.statSync(path.join(pub, f)).size;
for (const d of ['assets/tex', 'assets/sky', 'assets/models']) if (fs.existsSync(path.join(pub, d))) walk(path.join(pub, d));
fs.writeFileSync(path.join(pub, 'assets', 'manifest.json'), JSON.stringify({ files }, null, 0));
const total = Object.values(files).reduce((a, b) => a + b, 0);
console.log(`asset manifest: ${Object.keys(files).length} files, ${(total / 1048576).toFixed(1)} MB`);
