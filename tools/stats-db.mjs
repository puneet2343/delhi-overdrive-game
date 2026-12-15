// What is stored in each player-stats database. Usage: node --env-file=.env.local tools/stats-db.mjs
import { MongoClient } from 'mongodb';
const m = await new MongoClient(process.env.MONGODB_URI).connect();
for (const n of ['delhi_overdrive', 'delhi_overdrive_local', 'delhi_overdrive_test']) {
  const d = m.db(n), p = await d.collection('players').find().toArray();
  console.log(n, 'players', p.length, 'visits', await d.collection('sessions').countDocuments(), 'daily', await d.collection('daily').countDocuments());
  if (n !== 'delhi_overdrive_test') for (const x of p) console.log('  ', x.num, x.name || '(no name)', x.device.browser, x.device.os, 'visits', x.visits, 'play', x.play);
}
await m.close();
