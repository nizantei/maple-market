const $ = (sel) => document.querySelector(sel);
const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let deals = [];
let unknownItems = [];
let watchlist = [];
let selected = 0;
let view = 'cards';
let filter = '';
// Stale listings are hidden by default. A greyed-out card still reads as a
// deal, so showing a wall of them makes the app look full when it has nothing
// to offer. They stay one click away, because an old row is still a hint.
let showStale = false;
let settings = {};

async function api(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

// The live feed only carries ~10 minutes of sightings, so these thresholds
// are what 'probably still there' actually looks like.
const ageClass = (m) => (m < 5 ? 'age-green' : m < 15 ? 'age-amber' : 'age-red');
const ageText = (m) => (m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`);

function routeText(l) {
  return [l.channel ? `Ch ${l.channel}` : null, l.fmRoom, l.shopName]
    .filter(Boolean).join(' · ') || 'location not given';
}

// A stable colour per item, so the same thing looks the same every session.
function hueFor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

function iconHtml(l) {
  if (l.iconUrl) {
    return `<span class="icon"><img src="${esc(l.iconUrl)}" alt=""
      onerror="this.replaceWith(Object.assign(document.createElement('span'),
      {className:'letter',textContent:'${esc(l.itemName[0] || '?')}'}))"></span>`;
  }
  return `<span class="icon" style="background:hsl(${hueFor(l.itemName)} 62% 55%)">
    <span class="letter">${esc(l.itemName[0] || '?')}</span></span>`;
}

function cardHtml(deal, index, isNew) {
  const l = deal.listing;
  const basis = deal.reference.marketTypical
    ? `usual ${fmt(deal.reference.marketTypical)}`
    : (deal.reference.npcSell ? `NPC ${fmt(deal.reference.npcSell)}` : '');

  return `
    <article class="card ${index === selected ? 'sel' : ''} ${deal.stale ? 'stale' : ''} ${isNew ? 'flash' : ''}"
             data-i="${index}">
      <div class="card-top">
        ${iconHtml(l)}
        <div class="card-name">
          <b>${esc(l.itemName)}</b>
          <small>${esc(l.descriptor || basis || '')}</small>
        </div>
        <span class="badge ${deal.type}">${deal.type.replace('_', '-')}</span>
      </div>

      <div class="money">
        <span class="trip">+${fmt(Math.round(deal.tripProfit))}</span>
        <span class="per">${fmt(deal.qtyAffordable)} × ${fmt(Math.round(deal.unitMargin * 100) / 100)}</span>
      </div>

      <div class="flow">
        buy <b>${fmt(l.price)}</b>
        <span class="arrow">→</span>
        sell <b>${fmt(deal.target)}</b>
        ${basis ? `<span>· ${basis}</span>` : ''}
      </div>

      <div class="card-foot">
        <span class="route">${esc(routeText(l))}
          ${l.seller ? `<span class="seller">· ${esc(l.seller)}</span>` : ''}</span>
        <span class="age ${ageClass(deal.ageMin)}">${ageText(deal.ageMin)}</span>
      </div>
    </article>`;
}

function matchesFilter(d) {
  if (!filter) return true;
  const l = d.listing;
  return `${l.itemName} ${l.descriptor ?? ''} ${l.seller ?? ''} ch ${l.channel ?? ''} ${l.fmRoom ?? ''}`
    .toLowerCase().includes(filter.toLowerCase());
}

function visibleDeals() {
  return deals.filter((d) => matchesFilter(d) && (showStale || !d.stale));
}

// Say plainly how much of the list is actually actionable, and when nothing
// is, say what to do about it. A count on its own ("0 fresh") tells the user a
// fact but not a next step, which is the same as telling them nothing.
function renderSummary() {
  const all = deals.filter(matchesFilter);
  const fresh = all.filter((d) => !d.stale);
  const solid = fresh.filter((d) => d.confidence === 'high');
  const shaky = fresh.length - solid.length;
  const stale = all.length - fresh.length;
  const summary = $('#summary');

  if (!all.length) { summary.innerHTML = ''; return; }

  const toggle = stale
    ? ` <button id="toggle-stale" class="linky">${showStale ? 'hide' : 'show'} the ${stale} old ${stale === 1 ? 'one' : 'ones'}</button>`
    : '';

  if (!fresh.length) {
    const limit = settings.maxListingAgeMin ?? 15;
    summary.innerHTML = `<b class="cold">Nothing fresh to buy.</b>
      <span class="muted">Every one of these ${stale} listings is older than your
      ${limit}-minute limit, so they are almost certainly sold already.
      Go to the Live prices tab, press Ctrl+A then Ctrl+C, and paste it above.</span>${toggle}`;
    return;
  }

  summary.innerHTML = `<b>${solid.length} worth walking to</b> right now
    <span class="muted">· ${shaky} unverified${stale ? ` · ${stale} too old to trust` : ''}
    · keep the Live prices tab open, it gathers ~3-4 rows a minute</span>${toggle}`;
}

function render(newFingerprints = new Set()) {
  const list = visibleDeals();
  $('#empty').hidden = list.length > 0 || deals.length > 0;
  renderSummary();
  $('#deal-cards').hidden = view !== 'cards';
  $('#trip-view').hidden = view !== 'trips';

  if (view === 'cards') {
    $('#deal-cards').innerHTML = list
      .map((d) => cardHtml(d, deals.indexOf(d), newFingerprints.has(d.listing.fingerprint)))
      .join('');
    return;
  }

  // One trip per channel: everything you can buy without changing channel,
  // worth most first, because that is the order worth walking.
  const byChannel = new Map();
  for (const d of list) {
    const ch = d.listing.channel ?? 0;
    if (!byChannel.has(ch)) byChannel.set(ch, []);
    byChannel.get(ch).push(d);
  }

  // Listings with no channel cannot be walked to, so they go last however much
  // they are nominally worth.
  const groups = [...byChannel.entries()]
    .map(([ch, ds]) => ({ ch, ds, total: ds.reduce((s, d) => s + d.tripProfit, 0) }))
    .sort((a, b) => (a.ch ? 0 : 1) - (b.ch ? 0 : 1) || b.total - a.total);

  $('#trip-view').innerHTML = groups.map((g) => `
    <section class="trip-group">
      <div class="trip-head">
        <span>${g.ch ? `Channel ${g.ch}` : 'No channel given'}</span>
        <small>${g.ds.length} ${g.ds.length === 1 ? 'stop' : 'stops'}</small>
        <span class="sum">+${fmt(Math.round(g.total))}</span>
      </div>
      <div class="cards">
        ${g.ds.map((d) => cardHtml(d, deals.indexOf(d), newFingerprints.has(d.listing.fingerprint))).join('')}
      </div>
    </section>`).join('');
}

function renderUnknown() {
  $('#unknown-panel').hidden = unknownItems.length === 0;
  $('#unknown-list').innerHTML = unknownItems.map((name) => `
    <li><span>${esc(name)}</span>
      <span><input type="number" min="1" placeholder="NPC price" data-name="${esc(name)}">
      <button data-name="${esc(name)}">Save</button></span></li>`).join('');
}

function renderWatchlist() {
  $('#watch-list').innerHTML = watchlist.map((w) => `
    <li><span>${esc(w.itemName)} &le; ${fmt(w.maxBuyPrice)}</span>
      <button data-remove="${esc(w.itemName)}">Remove</button></li>`).join('');
}

async function chase(index, outcome) {
  const deal = deals[index];
  if (!deal) return;
  const result = await api('/api/chase', {
    fingerprint: deal.listing.fingerprint,
    outcome,
    boughtPrice: outcome === 'bought' ? deal.listing.price : null,
    qty: outcome === 'bought' ? deal.qtyAffordable : null,
  });
  deals = result.deals;
  selected = Math.min(selected, Math.max(deals.length - 1, 0));
  render();
}

function copyRoute(index) {
  const d = deals[index];
  if (d) navigator.clipboard.writeText(`${d.listing.itemName} — ${routeText(d.listing)}`).catch(() => {});
}

function notify(alerts) {
  if (!alerts.length) return;

  if (window.Notification && Notification.permission === 'granted') {
    for (const a of alerts.slice(0, 3)) {
      new Notification(`${a.listing.itemName} — +${fmt(Math.round(a.tripProfit))}`, {
        body: `${fmt(a.listing.price)} each · ${routeText(a.listing)}`,
        icon: a.listing.iconUrl ?? undefined,
      });
    }
  }

  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch { /* audio is a nicety, never a failure */ }
}

function fillSettings(incoming) {
  settings = incoming ?? {};
  for (const input of $('#settings').elements) {
    if (input.name && settings[input.name] !== undefined) input.value = settings[input.name];
  }
}

async function refresh() {
  const state = await api('/api/state');
  deals = state.deals;
  unknownItems = state.unknownItems ?? [];
  watchlist = state.watchlist;
  fillSettings(state.settings);
  $('#realized').textContent = `${fmt(state.realizedToday)} mesos`;
  $('#status').textContent = `${deals.length} deals · ${state.settings.world}`;
  render();
  renderWatchlist();
  renderUnknown();
}

// Where a paste's rows went. Three cards out of fifty rows is normal, but
// without an accounting the other forty-seven look lost, and a tool that
// looks like it is losing data does not get trusted.
function renderFunnel(funnel) {
  const box = $('#funnel');
  if (!funnel || !funnel.read) { box.hidden = true; return; }

  const steps = [
    [funnel.sold, 'already sold', 'they teach it prices, you cannot buy them'],
    [funnel.tooOld, 'too old', `past your ${settings.maxListingAgeMin ?? 15}-minute limit`],
    [funnel.noReference, 'no usual price yet', 'it will not guess what these are worth'],
    [funnel.notCheaper, 'not below usual', 'priced at or above the going rate'],
    [funnel.tooSmall, 'too small to bother', `under ${fmt(settings.minTripProfit ?? 500)} profit a trip`],
  ].filter(([n]) => n > 0);

  box.hidden = false;
  box.innerHTML = `
    <b>${funnel.read} rows read</b> →
    ${steps.map(([n, label, why]) =>
      `<span class="step" title="${esc(why)}">${n} ${esc(label)}</span>`).join(' · ')}
    ${steps.length ? '·' : ''}
    <b class="win">${funnel.worthWalking} worth walking to</b>`;
}

// The commonest cause of an empty read, by far: the Live prices table draws
// its headers immediately but fills the rows in a moment later, so copying the
// instant the tab opens captures the headings and nothing else. Say that first.
function pasteAdvice(text) {
  const lines = text.split('\n').filter((l) => l.trim()).length;
  const headerOnly = /item|price each|qty|where|when/i.test(text) && lines < 25;
  return `<span class="muted">${headerOnly
    ? `That looks like the Live prices page <b>before its rows loaded</b> — ${lines} lines,
       headings but no listings. Go back to the tab, wait until you can see rows of
       items on screen, then Ctrl+A, Ctrl+C and paste again.`
    : `${lines} lines came through but no price table was in them. Copy the
       <b>Live prices</b> page itself: click once on the page, wait for the rows to
       show, then Ctrl+A, Ctrl+C.`}
    <br>The exact text was kept in <code>data/last-paste.txt</code> if it needs checking.</span>`;
}

$('#import-btn').addEventListener('click', async () => {
  const text = $('#paste').value;
  if (!text.trim()) return;

  const report = $('#import-report');
  report.className = '';
  report.textContent = 'reading…';

  const result = await api('/api/import', { text });

  if (!result.ok) {
    report.className = 'error';
    report.innerHTML = `${esc(result.error)}
      ${pasteAdvice(text)}`;
    return;
  }

  const before = new Set(deals.map((d) => d.listing.fingerprint));
  deals = result.deals;
  unknownItems = result.unknownItems;

  // A paste that reads nothing is a failure, even though the request
  // succeeded. Saying "0 rows" beside a deal count from an older paste reads
  // as if it worked, so say what went wrong and what to try.
  if (result.rowsParsed === 0) {
    report.className = 'error';
    report.innerHTML = `Read 0 listings out of that.
      ${pasteAdvice(text)}`;
  } else {
    report.className = '';
    report.textContent = [
      `${result.format.replace('niadb-', 'NiaDB ')}`,
      `${result.rowsParsed} rows read`,
      result.npcPricesLearned ? `${result.npcPricesLearned} NPC prices` : null,
      result.rowsFailed ? `${result.rowsFailed} unreadable` : null,
    ].filter(Boolean).join(' · ');
    renderFunnel(result.funnel);
  }

  // Keep the text on a failed read so it can be retried or inspected; only
  // clear it once something actually came through.
  if (result.rowsParsed > 0) $('#paste').value = '';
  selected = 0;
  render(new Set(deals.map((d) => d.listing.fingerprint).filter((fp) => !before.has(fp))));
  renderUnknown();
  notify(result.alerts);
  $('#status').textContent = `${deals.length} deals`;
});

$('#settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = {};
  for (const input of e.target.elements) if (input.name) patch[input.name] = Number(input.value);
  deals = (await api('/api/settings', patch)).deals;
  render();
});

$('#filter').addEventListener('input', (e) => { filter = e.target.value.trim(); render(); });

// The summary is rewritten on every render, so the toggle inside it is bound
// by delegation rather than directly.
$('#summary').addEventListener('click', (e) => {
  if (!e.target.closest('#toggle-stale')) return;
  showStale = !showStale;
  render();
});

$('#view-cards').addEventListener('click', () => {
  view = 'cards';
  $('#view-cards').classList.add('on'); $('#view-trips').classList.remove('on');
  render();
});
$('#view-trips').addEventListener('click', () => {
  view = 'trips';
  $('#view-trips').classList.add('on'); $('#view-cards').classList.remove('on');
  render();
});

document.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const i = Number(card.dataset.i);
  selected = i;
  copyRoute(i);
  chase(i, 'bought');
});

$('#unknown-list').addEventListener('click', async (e) => {
  const button = e.target.closest('button[data-name]');
  if (!button) return;

  const name = button.dataset.name;
  const price = Number($(`#unknown-list input[data-name="${CSS.escape(name)}"]`).value);
  if (!price || price < 1) return;

  deals = (await api('/api/item', {
    name, npcSellPrice: price, npcBuyPrice: null, sourceUrl: 'entered by hand',
  })).deals;
  unknownItems = unknownItems.filter((n) => n !== name);
  render();
  renderUnknown();
});

$('#watch-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  watchlist = (await api('/api/watch', {
    itemName: f.itemName.value.trim(), maxBuyPrice: Number(f.maxBuyPrice.value), alertOn: 1,
  })).watchlist;
  f.reset();
  renderWatchlist();
});

$('#watch-list').addEventListener('click', async (e) => {
  const button = e.target.closest('button[data-remove]');
  if (!button) return;
  watchlist = (await api('/api/watch', { itemName: button.dataset.remove, remove: true })).watchlist;
  renderWatchlist();
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.matches('input, textarea')) { e.preventDefault(); $('#filter').focus(); return; }
  if (e.target.matches('input, textarea')) return;

  const list = visibleDeals();
  if (e.key === 'j') { selected = Math.min(selected + 1, deals.length - 1); render(); }
  else if (e.key === 'k') { selected = Math.max(selected - 1, 0); render(); }
  else if (e.key === 'Enter') { copyRoute(selected); chase(selected, 'bought'); }
  else if (e.key === 'x') { chase(selected, 'ignored'); }
  else return;

  if (list.length) document.querySelector('.card.sel')?.scrollIntoView({ block: 'nearest' });
});

if (window.Notification && Notification.permission === 'default') Notification.requestPermission();

refresh().catch((err) => { $('#status').textContent = `error: ${err.message}`; });
