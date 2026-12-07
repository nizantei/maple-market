# Maple Market

A personal Free Market deal finder for one player on **Windia** in MapleStory Classic World.
It takes market data pasted in by hand, compares each listing against NPC shop prices or the
item's own observed price history, and ranks what is worth buying by how much profit is
actually available on one trip.

Runs locally on one machine, for one person. Nothing is published, resold or redistributed.

![The deal desk](docs/screenshot.png)

## Data and attribution

Item and NPC shop prices come from **[NiaDB](https://meowdb.com/msclassic)**, used under
their [content reuse policy](https://meowdb.com/reuse). NiaDB is credited in the footer of
the application and in `data/npc-prices.json`, where every price carries the URL of the
page it was read from.

This tool makes **no automated requests** to any third-party site. All data enters by
manual paste. If automated polling is ever added, it will run only with NiaDB's written
permission and will follow their four rules: one serial request every 10 seconds, a
`User-Agent` naming the tool and a contact address, stable URLs with no cache-busting, and
an immediate stop on 429 or 403.

meso.watch is not accessed by this tool. Their terms prohibit automated access and
building a product from their data, so the tool does not read them.

MapleStory is a trademark of NEXON. This is an unaffiliated fan tool.

## Run it

On Windows, double-click **`maple-market.bat`**. It installs dependencies on first run,
starts the server, and opens the page. If it is already running it just opens the page
instead of starting a second copy. Close the window to stop it.

Or by hand:

```bash
npm install
npm start
```

Either way the app is at <http://127.0.0.1:5173>. Allow notifications when asked.

To import: open NiaDB's Free Market deals page in a browser, press **Ctrl+A** then
**Ctrl+C**, and paste into the box at the top of the page. There is no need to select the
table carefully — the parser finds the header row, ignores the site chrome above it, and
stops at the footer below it.

## Test it

```bash
npm test
```

100 tests across 11 files. The parsing, valuation, classification, ranking and alert logic
are pure functions with no I/O and no clock — time is always passed in — so the whole brain
of the application is tested without a browser or a database.

## How a deal is judged

| Badge | Meaning | Needs a buyer? |
|---|---|---|
| **RISK-FREE** | asking price is below what the NPC pays for the item | No |
| **UNDERCUT** | asking price is below the NPC's own selling price, so it resells to players just under what the NPC charges | Yes, but easy |
| **MARKET** | no NPC reference exists, so the price is judged against the median of what this tool has actually seen | Yes |

Deals are ranked by **trip profit** — unit margin times the quantity the budget can afford
— not by discount percentage. A 15%-off stack of 100 potions beats a 40%-off single item.

A few deliberate choices worth knowing:

- **Completed sales feed the price history but never appear as buyable deals.** A sold row
  is a record of something that already happened, not something you can click.
- **A single observation is never a reference price.** It is almost always the very listing
  being judged, and valuing a listing against itself is circular.
- **Asking prices only set a typical price when there are too few completed sales**, and
  the estimate is marked low confidence when they do, because an asking price is what a
  seller hoped for rather than what the item fetched.
- **Low confidence never raises an alert.** It can be shown and ranked, but it will not
  interrupt you.
- **Stale rows stay visible** under a "probably gone" divider rather than disappearing, so
  the choice to gamble on one is yours.

## A note on RISK-FREE deals

NPC buy-back in MapleStory runs at roughly 10% of the NPC selling price — a Blue Potion
sells for 220 and the NPC buys it back for 22. A player would have to list below that
buy-back price for a RISK-FREE deal to exist, which almost never happens for consumables.
The RISK-FREE lane is implemented and correct, but expect it to stay quiet. The real money
is in UNDERCUT.

`data/npc-prices.json` therefore leaves `npcBuyPrice` as `null` unless the sell-back price
was actually read off a NiaDB item page. It is never estimated, because a guessed buy-back
price would produce confidently wrong RISK-FREE deals.
