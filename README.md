# Maple Market

A personal Free Market deal desk for one player on **Windia** in MapleStory Classic World.
Paste a NiaDB page into it and it tells you what is worth buying right now, what you can
resell it for, and which channel and room to walk to.

Runs locally on one machine, for one person. Nothing is published, resold or redistributed.

![The deal desk](docs/screenshot.png)

## Run it

Double-click **`maple-market.bat`**. It installs dependencies on first run, starts the
server, and opens the page. If it is already running it just opens the page. Close the
window to stop it.

By hand: `npm install` then `npm start`, and open <http://127.0.0.1:5173>.

## Use it

1. Click **Live prices** and **leave that tab open while you play**. It is a stream, not
   a snapshot: it collects about 3-4 new rows a minute, so a tab left open for an hour
   holds far more than one just opened. A fresh load has around 10 rows; one open for
   45 minutes had 162.
2. When you want a shopping run: **Ctrl+A**, **Ctrl+C** on that tab.
3. **Ctrl+V** into the box here, press **Import**.
4. Walk to the top card. Click it to copy the route and mark it bought.

Click **Deals page** occasionally too. It is a different thing: it teaches the tool what
items *usually* sell for and what NPCs pay for them, which is how live listings get judged.

`j` `k` move · `Enter` buy and copy route · `x` dismiss · `/` filter.

## What it knows, and what it refuses to guess

| Badge | Meaning | Needs a buyer? |
|---|---|---|
| **RISK-FREE** | asking price is below what the NPC pays | No |
| **UNDERCUT** | below the NPC's own price, so it resells just under it | Yes, but easy |
| **MARKET** | no NPC sells it, judged against the usual market price | Yes |

Deals are ranked **trustworthy first, then by trip profit** — unit margin times the
quantity your budget can afford. Not by discount percentage: a 15%-off stack of 100 potions
beats a 40%-off single item, and a shaky big number must never outrank a solid small one.

The tool deliberately returns *nothing* rather than a confident guess when:

- **The item is equipment.** Every piece rolls its own stats, so two listings sharing a name
  are not the same product. NiaDB leaves weapons and armour out of its own deals page for
  the same reason.
- **The sightings are too scattered.** If the highest is more than 3× the lowest, that is
  two different things wearing one name, not one price with noise.
- **There is only one sighting**, which is almost always the very listing being judged.
  Valuing a listing against itself is circular.
- **A sale has not happened.** Asking prices only set a typical price when completed sales
  are too few, and the result is marked low confidence when they do.

Completed sales feed price history but never appear as something to buy.

## What the data is actually like

Measured by sampling the live page three times across 18 minutes:

- The live page is a stream that fills while open, at roughly **3-4 rows a minute**. Freshly
  loaded it holds ~10 rows; left open 45 minutes it held 162 reaching back an hour.
- It turns over about **10% per minute** — 58% of rows were new after 6 minutes, 96% after
  12. Half-life is roughly 5 minutes.
- So one paste buys you a few minutes of truth. Paste again every few minutes while you
  shop. This is also why automated polling is worth asking NiaDB for.
- A typical paste yields **1–3 deals actually worth walking to**. The rest are too old or
  unverifiable. The page says so out loud rather than padding the list.

Every paste accumulates: listings, confirmed sales, usual prices, NPC buy-back prices,
sellers and channels all persist in SQLite, so the picture gets better the longer you use
it. Four imports produced 331 listings, 41 confirmed sales, 137 usual prices, 26 NPC
buy-back prices, across 38 channels and 32 sellers.

## Data and attribution

Prices and item data come from **[NiaDB](https://meowdb.com/msclassic)**, used under their
[content reuse policy](https://meowdb.com/reuse). NiaDB is credited in the page footer and
in `data/npc-prices.json`, where every price carries the URL it was read from. Item sprites
come from **[maplestory.io](https://maplestory.io)**, the same icon source NiaDB credits.

This tool makes **no automated requests** to any third-party site. All data enters by manual
paste. If polling is ever added it will run only with NiaDB's written permission and follow
their four rules: one serial request every 10 seconds, a `User-Agent` naming the tool and a
contact address, stable URLs with no cache-busting, and an immediate stop on 429 or 403.

meso.watch is not accessed. Their terms prohibit automated access and building a product
from their data.

MapleStory is a trademark of NEXON. This is an unaffiliated fan tool.

## Test it

```bash
npm test
```

137 tests. Parsing, valuation, classification, ranking and alerting are pure functions with
no I/O and no clock — time is always passed in — so the whole brain is tested without a
browser or a database.

## How it is put together

```
server/
  parse/   detect.js  niadb-live.js  niadb-deals.js  table.js
  rank/    valuation.js  profit.js  rank.js
  lib/     meso.js  fingerprint.js
  db.js  pipeline.js  alerts.js  icons.js  index.js
web/       index.html  app.js  style.css
data/      npc-prices.json  item-icons.json  maple.db (gitignored)
```

`parse/`, `rank/` and `alerts.js` are pure. Only `db.js`, `index.js` and `icons.js` touch
the outside world.
