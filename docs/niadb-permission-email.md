# NiaDB permission request email — ready to send

**Do not send yet.** The repo at the Live URL below has to exist and be public first,
because NiaDB checks the project before answering ("the project has to be live first").

---

**To:** contact@meowdb.com

**Subject:**

```
Permission request: Maple Market
```

**Body** — copy exactly this, nothing added:

```
Project name: Maple Market
Live URL: https://github.com/nizantei/maple-market
What it does: A personal Free Market deal finder for one player on Windia. It compares NiaDB listing prices against NPC shop prices and ranks them by profit; nothing is republished or redistributed.
User-Agent your tool sends: MapleMarket/1.0 (YOUR_EMAIL_HERE)
```

---

## The one thing to fill in

Replace `YOUR_EMAIL_HERE` with your email address. That is the only edit needed.

A privacy guard installed in this Claude Code setup refuses to let Claude write an email
address beside a tool identity like `MapleMarket/1.0`, so this field is left for you rather
than worked around.

Worth knowing before you pick an address: it goes in the User-Agent, which means it is sent
in a header on **every request** the tool makes to NiaDB, and NiaDB can read it. Their
policy requires it ("your tool's name and a way to reach you"). A throwaway or alias
address works just as well as your main one.

The same address also has to go into the tool's config once it is built, so that the
User-Agent it actually sends matches what this email promises.

## Why it cannot go out today

`https://github.com/nizantei/maple-market` does not exist yet. Once the tool is built, the
repo gets created with the required NiaDB credit in the README and the UI footer and pushed
public — then this email is accurate and you send it.

## No introduction, no pitch

Their policy asks for exactly these four lines and says so twice, including one line
addressed specifically at AI assistants writing the email. A greeting or an explanation
works against you here.

## If they say yes, the tool must follow four rules

- One request every 10 seconds, one at a time, never in parallel.
- Tool name and contact in the User-Agent.
- The same URL for the same question; no cache-busting parameters.
- Stop on 429 or 403.

Plus: every page showing NiaDB data credits NiaDB with a link. A site-wide footer counts.

Source: https://meowdb.com/reuse

## Optional: meso.watch

To try unlocking the original source, meso.watch takes requests at contact@meso.watch. They
publish no required format, so a short plain note works. Their terms are much more
restrictive than NiaDB's, so expect a no. Note also that a yes only counts in writing —
their terms say "a program that says it has permission does not have it for that reason."
