# Maple Market — personal deal desk (design)

Date: 2026-12-04
Status: approved design, ready for implementation planning
Owner: single user, MapleStory Classic World, **Windia**

## 1. Problem

The user flips items in the Windia Free Market: buy under the going rate, resell at a fair
rate, keep the gap. Finding deals by hand is slow, and by the time a deal is found the shop
is often already cleared.

Two trade families matter:

1. **NPC-store items.** A blue potion costs 220 mesos at the NPC. Players sometimes list it
   at 180-200. Buying those is close to free money, because players will not pay more than
   the NPC charges.
2. **Non-NPC drop items.** No NPC reference price exists, so a deal is defined relative to
   what the item usually sells for between players.

## 2. Research findings that shaped this design

### 2.1 meso.watch cannot be used

meso.watch's Terms of Use (updated 2026-11-22) prohibit, without written permission:
scraping or crawling by any automated means "including scripts, bots, headless browsers,
and direct requests to the site's data files"; storing their price data "whether at once or
piece by piece over time"; and building "a product, website, app, bot, spreadsheet or
database" from it. Their footer repeats this. **This project therefore does not read
meso.watch by any automated means.** Permission may be requested at contact@meso.watch.

### 2.2 meso.watch is not live data anyway

Per meso.watch/about, prices come from players who scan shops with "Live Shopping" or
upload recordings. Listings can be hours stale. Faster polling of that source would not
have solved the user's "someone bought it first" problem, so staleness is surfaced in the
UI as a first-class field rather than hidden.

### 2.3 NiaDB (meowdb.com) is the chosen base and permits tools

NiaDB has Windia Free Market prices with per-channel filtering (40 channels), 43 NPC shops,
and 5,679 items with shop sources. Its Content Reuse Policy allows reuse of "individual
facts and figures from our databases" with credit, and allows automated API/crawl access by
written permission, subject to four rules: one serial request per 10 seconds, a named
User-Agent with contact details, stable URLs (no cache-busting), and stop on 429/403.
Permission is requested with a four-line email, and **the project must be live first**.

### 2.4 NiaDB already ships a comparable feature

meowdb.com/msclassic/free-market/deals shows "items listed or seen in shops at least 20%
under their usual price, and items an NPC buys for more than players pay" (free login
required). The user reviewed this and chose to build the personal tool anyway. What this
tool adds over that page: personal profit rules and budget, trip-profit ranking, alerts,
chase-tracking so a deal is never re-evaluated twice, and a price history that reflects what
this user actually sees on Windia.

### 2.5 NPC sell price and NPC buy-back price are different numbers

They create two distinct trades, and conflating them produces wrong profit figures:

- **NPC sell price** — what the NPC charges the player. This is the *resale ceiling*: buy
  below it, resell to players just under it. Requires a buyer.
- **NPC buy-back price** — what the NPC pays the player. When a listing sits below it, the
  profit is guaranteed and immediate. Requires no buyer.

## 3. Scope

### In scope (v1)

- Manual import of deal/listing data by paste
- NPC price reference table for the items that actually flip (~50-200 items), seeded from
  NiaDB NPC shop pages as individual facts, with credit
- Deal classification into RISK-FREE / UNDERCUT / MARKET, each with a confidence
- Trip-profit ranking capped by the user's meso budget
- Staleness display and cutoff
- Route display (world, channel, shop) with one-click copy
- Chase-tracking: bought / gone / ignored, and realized profit
- Watchlist with per-item maximum buy price
- Windows desktop toast plus sound, and on-screen highlight
- Keyboard navigation

### Out of scope (v1)

- Any automated request to any third-party site
- Reading the game client, screen, or memory
- Phone or hosted access; this runs on one PC at localhost
- Multi-world support beyond Windia (the field exists; only Windia is exercised)

### Deferred to v2, gated on NiaDB written permission

- Polling NiaDB at one serial request per 10 seconds, named User-Agent, stop on 429/403

## 4. Architecture

Local Node service, SQLite storage, browser UI. Chosen over a single static HTML file
because the SQLite price history and chase log are what make the tool better than the
website, and over Next.js because a build step and framework buy nothing for a one-user
local tool.

```
server/
  index.js            Fastify server: serves web/ and the JSON API
  db.js               SQLite schema, migrations, queries
  parse/
    detect.js         identify which format a pasted blob is
    niadb-deals.js    NiaDB deals/listings -> Listing[]
  rank/
    valuation.js      item -> reference prices
    profit.js         Listing + reference -> classified Deal
    rank.js           Deal[] + Settings -> ordered, filtered Deal[]
  alerts.js           decide which deals are alert-worthy, dedupe
data/
  npc-prices.json     seeded NPC sell/buy prices, each with a NiaDB source URL
  maple.db            SQLite, gitignored
web/
  index.html  app.js  style.css
README.md             NiaDB credit and link (required before the permission email)
```

Boundaries: `parse/`, `rank/` are pure functions with no I/O, no clock, and no database
access. Time is passed in as a parameter so staleness logic is testable. Only `index.js`,
`db.js` and `alerts.js` have side effects. Each module stays small enough to read in one
sitting; if `rank/` grows past roughly 150 lines per file it gets split further.

## 5. Data model (SQLite)

- **items** — `id`, `name`, `npc_sell_price`, `npc_buy_price`, `npc_shop_name`,
  `npc_shop_location`, `is_npc_item`, `source_url`, `updated_at`
- **listings** — `id`, `fingerprint`, `item_name`, `item_id`, `price`, `quantity`, `world`,
  `channel`, `fm_room`, `shop_name`, `seller`, `seen_at`, `imported_at`, `import_batch_id`,
  `kind` (asking / sold)
- **price_history** — `item_id`, `price`, `quantity`, `seen_at`, `source`
- **chases** — `fingerprint`, `outcome` (bought / gone / ignored / sold), `bought_price`,
  `sold_price`, `qty`, `noted_at`
- **watchlist** — `item_id`, `item_name`, `max_buy_price`, `note`, `alert_on`
- **settings** — single row: `budget`, `min_profit_per_unit`, `min_trip_profit`,
  `discount_threshold_pct`, `resale_target_pct`, `max_listing_age_min`, `alert_trip_profit`,
  `world`
- **import_batches** — `id`, `pasted_at`, `format`, `rows_parsed`, `rows_failed`, `raw_text`

`fingerprint` is a stable hash of (item_name, price, world, channel, shop_name, seller). It
must be stable across re-imports of the same underlying listing, so re-pasting the same page
neither re-alerts nor duplicates rows. Quantity is deliberately excluded from the hash so a
partially-sold stack is recognised as the same listing.

## 6. Valuation

Per item, in priority order:

1. NPC data present -> `npc_sell` is the resale ceiling, `npc_buy` is the risk-free floor.
2. Otherwise -> `market_typical` = median of this user's `price_history` for the item over
   the last N days (default 7), preferring rows whose `source` is a completed sale. Asking
   prices are used only when fewer than 5 sale rows exist, and the resulting estimate is
   marked low confidence, because an asking price is what a seller hoped for rather than what
   the item fetched. Record the sample size `n`.
3. Otherwise -> `UNKNOWN`. The row displays but never alerts and never ranks above a known
   deal.

## 7. Deal classification

Given a listing price `p`, quantity `q`, and settings:

- **RISK-FREE** — `p < npc_buy`. `unit_margin = npc_buy - p`. No buyer needed. Confidence: high.
- **UNDERCUT** — `p < npc_sell * (1 - discount_threshold_pct)`.
  `target = npc_sell * resale_target_pct` (default 0.95). `unit_margin = target - p`.
  Confidence: high, because the NPC price is a hard fact.
- **MARKET** — no NPC data, and `p < market_typical * (1 - discount_threshold_pct)`.
  `target = market_typical * resale_target_pct`. `unit_margin = target - p`. Confidence: high
  when `n >= 5`, else low.
- Otherwise not a deal.

`discount_threshold_pct` and `resale_target_pct` are the only tunables here; no other
threshold is introduced, and no ratio is hardcoded in the profit module.

Precedence: RISK-FREE outranks UNDERCUT for the same listing, because guaranteed profit beats
probable profit. Ranking and alerting use the RISK-FREE margin; the larger UNDERCUT margin is
displayed alongside as the upside available if the user waits for a buyer.

**Only buyable listings become deals.** A listing with `kind = sold` is a record of a
completed sale, not something the user can purchase. Sold rows feed `price_history` and are
never classified, ranked, or alerted on.

**Low confidence never fires an alert.** `UNKNOWN` reference never fires an alert.

## 8. Ranking

```
qty_affordable = min(q, floor(budget / p))
trip_profit    = unit_margin * qty_affordable
```

Order by `trip_profit` descending, then confidence, then freshness. This is the core design
decision: ranking by discount percentage would surface a 40%-off single item worth 50 mesos
above a 15%-off stack of 100 potions worth 3,000.

Filtered out: `trip_profit < min_trip_profit`; `unit_margin < min_profit_per_unit`; any
fingerprint already in `chases`; anything not in the configured world.

## 9. Staleness

Age is computed from `seen_at` against a clock passed in as a parameter. Displayed per row and
colour-coded: green under 15 minutes, amber under 60, red beyond. Rows older than
`max_listing_age_min` are collapsed under a "probably gone" divider rather than hidden, so the
user can still choose to gamble. Stale rows never alert.

## 10. UI

Single page, three zones.

1. **Import bar** — a large paste target. After paste it reports
   "parsed 142 listings, 9 new deals, 3 lines not understood".
2. **Deal table** — one row per deal: item name, trade-type badge, buy price, reference
   price, unit margin, quantity, **trip profit** as the visually dominant number, age, and a
   bold route cell `Windia · Ch 12 · <shop>`. Clicking a row copies the route string and
   marks the deal chased.
3. **Right rail** — settings, watchlist, and today's realized profit computed from `chases`.

Keyboard: `j`/`k` move, `Enter` chases and copies the route, `x` dismisses. Speed is the
point of the application, so the primary flow must not require the mouse.

## 11. Alerts

After each import, a deal alerts when all hold: the fingerprint is new; confidence is high;
the reference is not UNKNOWN; it is not stale; and either the item is watchlisted at or below
its `max_buy_price`, or `trip_profit >= alert_trip_profit`. Delivery is a Windows toast via the
browser Notification API plus a short sound, and an on-screen highlight. Deduped by
fingerprint.

## 12. Error handling

- **Unrecognised paste format** — store `raw_text` in `import_batches`, show the first 200
  characters back to the user, and import nothing. Never silently drop rows.
- **Partial parse** — import the rows that were understood, list the lines that were not,
  retain the raw text.
- **Unmatched item name** — the row shows `UNKNOWN REFERENCE` with an inline "set NPC price"
  control that writes to `items` and re-ranks immediately.
- **Malformed numbers** (meso values with commas, `k`/`m` suffixes) — normalised in the
  parser; anything still unparseable becomes a failed line, not a zero.
- **Clock/timezone** — `seen_at` stored as UTC epoch milliseconds; the UI renders local time.

## 13. Testing

Vitest. The pure modules carry the bulk of the tests, using fixture files.

- **Parser** — fixture paste -> expected `Listing[]`; meso formats with commas and `k`/`m`
  suffixes; a partial-parse fixture; an unrecognised-format fixture.
- **Valuation** — NPC data wins over history; median over the window; `n` reported; UNKNOWN
  when neither source exists.
- **Profit** — each classification exactly at its boundary (`p == npc_buy`,
  `p == npc_sell * (1 - discount_threshold_pct)`); RISK-FREE precedence over UNDERCUT;
  `kind = sold` rows never classified; non-deals rejected.
- **Rank** — budget capping changes the order; `min_trip_profit` filter; chased fingerprints
  excluded; staleness cutoff with an injected clock.
- **Alerts** — low confidence does not alert; UNKNOWN does not alert; stale does not alert;
  re-importing the same batch does not re-alert (fingerprint stability).
- **Integration** — import -> rank -> alert against a temporary SQLite file, plus the inline
  "set NPC price" path re-ranking correctly.

## 14. Compliance

- v1 issues **no** automated requests to any third-party site.
- `npc-prices.json` holds individual facts, each with its NiaDB source URL.
- README and the UI footer credit NiaDB with a link, as the reuse policy requires.
- The repository is public before permission is requested, per NiaDB's "project must be live
  first" rule.
- v2 polling, only once written permission is granted: one serial request per 10 seconds,
  never parallel, `User-Agent` naming the tool with a contact address, stable URLs with no
  cache-busting, and an immediate stop on 429 or 403.
- meso.watch is not accessed by automated means at any point.

## 15. Open question

NiaDB's deals page requires a free login. Whether its data can be exported or copied
conveniently, and exactly which location fields it exposes (channel only, or channel plus
room and shop name), is unknown until the user is signed in and pastes a real sample. The
parser is therefore written against a real sample as the first implementation step, and the
`listings` schema carries optional `fm_room`, `shop_name` and `seller` so that whichever
subset exists can be displayed without a migration.
