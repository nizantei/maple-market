import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { importPaste, currentDeals, currentUnknownItems } from './pipeline.js';
import { loadIcons } from './icons.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const PORT = Number(process.env.PORT ?? 5173);

const db = openDb(join(root, 'data', 'maple.db'));
const icons = loadIcons(join(root, 'data', 'item-icons.json'));
console.log(`Loaded ${icons.size} item icon names.`);

// Attach the sprite URL at the edge, so the ranking code stays free of
// presentation and the 2 MB icon map never goes to the browser.
const withIcons = (deals) => deals.map((d) => ({
  ...d,
  listing: { ...d.listing, iconUrl: icons.iconUrlFor(d.listing.itemName) },
}));

// Seed NPC prices on every boot, so edits to the JSON take effect on restart.
try {
  const seed = JSON.parse(readFileSync(join(root, 'data', 'npc-prices.json'), 'utf8'));
  for (const item of seed.items) db.upsertItem(item);
  console.log(`Seeded ${seed.items.length} NPC prices.`);
} catch (err) {
  console.warn(`Could not read data/npc-prices.json: ${err.message}`);
}

const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
await app.register(fastifyStatic, { root: join(root, 'web'), prefix: '/' });

app.get('/api/state', () => ({
  settings: db.getSettings(),
  deals: withIcons(currentDeals(db, { now: Date.now() })),
  unknownItems: currentUnknownItems(db, { now: Date.now() }),
  watchlist: [...db.watchlistMap().values()],
  realizedToday: db.realizedProfit(new Date().setHours(0, 0, 0, 0)),
}));

app.post('/api/import', (req) => {
  const text = req.body?.text ?? '';
  const result = importPaste(db, text, { now: Date.now() });

  // Keep the last paste on disk. When a paste yields nothing there is no way to
  // tell why without seeing the exact text the browser put on the clipboard,
  // and the user cannot be asked to read their own clipboard back to us.
  // Local file, gitignored, overwritten each time.
  try {
    writeFileSync(join(root, 'data', 'last-paste.txt'), text, 'utf8');
  } catch { /* diagnostics must never break an import */ }

  return { ...result, deals: withIcons(result.deals), alerts: withIcons(result.alerts) };
});

app.post('/api/settings', (req) => {
  db.updateSettings(req.body ?? {});
  return { settings: db.getSettings(), deals: withIcons(currentDeals(db, { now: Date.now() })) };
});

app.post('/api/chase', (req) => {
  db.recordChase({ ...req.body, notedAt: Date.now() });
  return { deals: withIcons(currentDeals(db, { now: Date.now() })) };
});

app.post('/api/item', (req) => {
  db.upsertItem({ ...req.body, updatedAt: Date.now() });
  return { deals: withIcons(currentDeals(db, { now: Date.now() })) };
});

app.post('/api/watch', (req) => {
  if (req.body?.remove) db.removeWatch(req.body.itemName);
  else db.addWatch(req.body);
  return { watchlist: [...db.watchlistMap().values()] };
});

// Bound to localhost on purpose: this is a single-user tool and must not be
// reachable from the network.
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`Maple Market ready at http://127.0.0.1:${PORT}`);
