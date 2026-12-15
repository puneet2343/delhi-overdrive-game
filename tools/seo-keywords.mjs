// Collects what people in India really type into Google (public search suggestions), grouped by the page that should
// answer it. No personal data is sent. Usage: node tools/seo-keywords.mjs [data/seo-keywords.csv]
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] || 'data/seo-keywords.csv';
const SEEDS = ['delhi game', 'delhi car game', 'delhi bus game', 'delhi police game', 'indian car game', 'indian driving game', 'indian bike game', 'indian bus game',
  'indian police game', 'indian auto rickshaw game', 'auto rickshaw game', 'tuk tuk game', 'indian open world game', 'open world browser game', 'open world car game',
  'india game', 'indian game online', 'car game online', 'bike game online', 'parliament game', 'helicopter game online', 'gadi wala game', 'auto wala game', 'bus wala game',
  'police wala game', 'गाड़ी वाला गेम', 'ऑटो वाला गेम', 'इंडियन गेम', 'बस वाला गेम', 'पुलिस वाला गेम', 'बाइक वाला गेम'];
const TAILS = ['', ...'abcdefghijklmnopqrstuvwxyz', 'online', 'online free', 'no download', 'for pc', 'in browser', '3d', 'play'];

// first match wins
const GROUPS = [
  ['skip: other meaning', /satta|matka|market|result|chart|lottery|cheat|code\b|codes|apk|mod\b|shop|zone|ticket|cafe|console|laptop|commonwealth|asian games|answer|recruit|salary|vacancy|चीट|कोड/i],
  ['skip: other game or brand', /\bgta\b|pubg|bgmi|free fire|\bff\b|roblox|minecraft|hill climb|xbox|\bps[2-5]\b|steam/i],
  ['/hi', /[ऀ-ॿ]/],
  ['/auto-rickshaw-game', /auto|rickshaw|rikshaw|tuk/i],
  ['/bus-game', /\bbus/i],
  ['/police-game', /police|chor|cop\b/i],
  ['/bike-game', /bike|motorcycle|scooty|scooter|moto/i],
  ['/places', /parliament|sansad|connaught|map/i],
  ['/open-world-game', /open world|free roam|browser|city game/i],
  ['/indian-driving-game', /car|gadi|driving|racing|driv/i],
  ['/delhi-game', /delhi|dilli|india/i],
];

const found = new Map();
const jobs = SEEDS.flatMap((s) => TAILS.map((t) => `${s} ${t}`.trim()));
let fail = 0;
for (const q of jobs) {
  try {
    const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&hl=en&gl=in&ie=utf-8&oe=utf-8&q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error(r.status);
    for (const k of JSON.parse(await r.text())[1]) found.set(k, (found.get(k) || 0) + 1);
  } catch (e) {
    if (++fail > 15) { console.log('stopping: too many refusals', e.message); break; }
  }
  await new Promise((r) => setTimeout(r, 120));
}
const rows = [...found].map(([k, n]) => ({ k, n, g: (GROUPS.find(([, re]) => re.test(k)) || ['unsorted'])[0] }));
rows.sort((a, b) => a.g.localeCompare(b.g) || b.n - a.n);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, '﻿group,search,times suggested\n' + rows.map((r) => `${r.g},"${r.k.replace(/"/g, '""')}",${r.n}`).join('\n'));
console.log(`${jobs.length} questions asked, ${fail} failed, ${rows.length} different searches -> ${out}`);
for (const g of new Set(rows.map((r) => r.g))) {
  const l = rows.filter((r) => r.g === g);
  const words = {};
  for (const r of l) for (const w of r.k.toLowerCase().split(/\s+/)) words[w] = (words[w] || 0) + 1;
  console.log(`\n## ${g}: ${l.length}\n  top: ${l.slice(0, 22).map((r) => r.k).join(' | ')}\n  words: ${Object.entries(words).sort((a, b) => b[1] - a[1]).slice(0, 28).map(([w, n]) => `${w} ${n}`).join(', ')}`);
}
