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

function visibleDeals() {
  if (!filter) return deals;
  const q = filter.toLowerCase();
  return deals.filter((d) => {
    const l = d.listing;
    return `${l.itemName} ${l.descriptor ?? ''} ${l.seller ?? ''} ch ${l.channel ?? ''} ${l.fmRoom ?? ''}`
      .toLowerCase().includes(q);
  });
}

// Say plainly how much of the list is actually actionable. Most of it usually
// is not, and hiding that would make the tool look better than it is.
function renderSummary(list) {
  const fresh = list.filter((d) => !d.stale);
  const solid = fresh.filter((d) => d.confidence === 'high');
  const shaky = fresh.length - solid.length;
  const stale = list.length - fresh.length;

  if (!list.length) { $('#summary').textContent = ''; return; }

  $('#summary').innerHTML = `
    <b>${solid.length} worth walking to</b> right now
    <span class="muted">· ${shaky} unverified · ${stale} too old to trust
    · the live feed only covers the last ~10 minutes, so paste again every few minutes</span>`;
}

function render(newFingerprints = new Set()) {
  const list = visibleDeals();
  $('#empty').hidden = list.length > 0;
  renderSummary(list);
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

function fillSettings(settings) {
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

$('#import-btn').addEventListener('click', async () => {
  const text = $('#paste').value;
  if (!text.trim()) return;

  const report = $('#import-report');
  report.className = '';
  report.textContent = 'reading…';

  const result = await api('/api/import', { text });

  if (!result.ok) {
    report.className = 'error';
    report.textContent = `Could not read that. ${result.error}`;
    return;
  }

  const before = new Set(deals.map((d) => d.listing.fingerprint));
  deals = result.deals;
  unknownItems = result.unknownItems;

  report.textContent = [
    `${result.format.replace('niadb-', 'NiaDB ')}`,
    `${result.rowsParsed} rows`,
    `${result.deals.length} deals`,
    result.npcPricesLearned ? `${result.npcPricesLearned} NPC prices` : null,
    result.rowsFailed ? `${result.rowsFailed} unreadable` : null,
  ].filter(Boolean).join(' · ');

  $('#paste').value = '';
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
