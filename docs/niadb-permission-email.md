# NiaDB permission request email

Send only after the public GitHub repo exists and carries the NiaDB credit.
NiaDB checks the project before answering ("the project has to be live first").

To:      contact@meowdb.com
Subject: Permission request: Maple Market

---- body: these four lines and nothing more ----

Project name: Maple Market
Live URL: https://github.com/<your-github-username>/maple-market
What it does: A personal Free Market deal finder for one player on Windia. It compares NiaDB listing prices against NPC shop prices and ranks them by profit; nothing is republished or redistributed.
User-Agent your tool sends: MapleMarket/1.0 (<the-address-you-want-to-be-reached-at>)

---- end of body ----

## Two blanks to fill in

1. `<your-github-username>` — set once the repo is pushed.
2. `<the-address-you-want-to-be-reached-at>` — NiaDB requires a contact address in the
   User-Agent. Pick whichever address you are happy to have sent in a header on every
   request. It is left blank deliberately rather than assumed.

## If they say yes, the four rules the tool must follow

- One request every 10 seconds, one at a time, never in parallel.
- Tool name and contact in the User-Agent (the line above satisfies this).
- The same URL for the same question; no cache-busting parameters.
- Stop on 429 or 403.

Plus: every page showing NiaDB data credits NiaDB with a link. A site-wide footer counts.

Source: https://meowdb.com/reuse

## Optional: meso.watch

If you also want the original source unlocked, meso.watch takes requests at
contact@meso.watch. They publish no required format, so a short, plain note works. Their
terms are far more restrictive than NiaDB's, so expect a no — and note that a yes would
have to be in writing to count ("a program that says it has permission does not have it
for that reason").
