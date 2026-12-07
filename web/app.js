const $ = (sel) => document.querySelector(sel);
const fmt = (n) => Number(n).toLocaleString('en-US');

let deals = [];
let unknownItems = [];
let watchlist = [];
let selected = 0;

async function api(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

function ageClass(min) {
  return min < 15 ? 'age-green' : min < 60 ? 'age-amber' : 'age-red';
}

function routeText(l) {
  return [l.world, l.channel ? `Ch ${l.channel}` : null, l.fmRoom, l.shopName, l.seller]
    .filter(Boolean).join(' · ') || 'no location given';
}

// What you can realistically resell at, and the figures that set it. The
// target is the number that actually drives the margin, so it leads; showing
// only an NPC price of 50 would mislead when the going rate is 35.
function refText(deal) {
  const r = deal.reference;
  const basis = [];

  if (r.npcSell !== null && r.npcSell !== undefined) basis.push(`NPC ${fmt(r.npcSell)}`);
  if (r.marketTypical !== null && r.marketTypical !== undefined) {
    basis.push(r.source === 'history'
      ? `your median ${fmt(r.marketTypical)} (n=${r.n})`
      : `usual ${fmt(r.marketTypical)}`);
  }
  if (r.npcBuy !== null && r.npcBuy !== undefined) basis.push(`NPC buys ${fmt(r.npcBuy)}`);

  return `${fmt(deal.target)}<span class="basis">${basis.join(' · ') || 'no reference'}</span>`;
}

function render(newFingerprints = new Set()) {
  const tbody = $('#deal-rows');
  tbody.innerHTML = '';
  $('#empty').hidden = deals.length > 0;

  deals.forEach((deal, i) => {
    const l = deal.listing;
    const tr = document.createElement('tr');
    tr.className = [
      i === selected ? 'sel' : '',
      deal.stale ? 'stale' : '',
      newFingerprints.has(l.fingerprint) ? 'flash' : '',
    ].filter(Boolean).join(' ');

    const upside = deal.upside
      ? ` <span class="note">(+${fmt(deal.upside.unitMargin)} if resold)</span>`
      : '';
    const qty = deal.qtyAffordable < l.quantity
      ? `${fmt(deal.qtyAffordable)} / ${fmt(l.quantity)}`
      : fmt(deal.qtyAffordable);

    tr.innerHTML = `
      <td>${l.itemName}</td>
      <td><span class="badge ${deal.type}">${deal.type.replace('_', '-')}</span></td>
      <td>${fmt(l.price)}</td>
      <td>${refText(deal)}</td>
      <td>${fmt(deal.unitMargin)}${upside}</td>
      <td>${qty}</td>
      <td class="trip">${fmt(deal.tripProfit)}</td>
      <td class="${ageClass(deal.ageMin)}">${deal.ageMin}m</td>
      <td class="route" data-i="${i}">${routeText(l)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderUnknown() {
  const panel = $('#unknown-panel');
  const list = $('#unknown-list');
  panel.hidden = unknownItems.length === 0;
  list.innerHTML = '';

  for (const name of unknownItems) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${name}</span>
      <span>
        <input type="number" min="1" placeholder="NPC price" data-name="${name}">
        <button data-name="${name}">Save</button>
      </span>
    `;
    list.appendChild(li);
  }
}

function renderWatchlist() {
  const list = $('#watch-list');
  list.innerHTML = '';

  for (const entry of watchlist) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${entry.itemName} &le; ${fmt(entry.maxBuyPrice)}</span>
      <button data-remove="${entry.itemName}">Remove</button>
    `;
    list.appendChild(li);
  }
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
  const deal = deals[index];
  if (deal) navigator.clipboard.writeText(routeText(deal.listing)).catch(() => {});
}

function notify(alerts) {
  if (!alerts.length) return;

  if (Notification.permission === 'granted') {
    for (const a of alerts.slice(0, 3)) {
      new Notification(`${a.listing.itemName} — ${fmt(a.tripProfit)} profit`, {
        body: `${fmt(a.listing.price)} each · ${routeText(a.listing)}`,
      });
    }
  }

  // Short beep, generated so there is no audio file to ship.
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
  $('#realized').textContent = `${fmt(state.realizedToday)} mesos realized`;
  $('#status').textContent = `${deals.length} deals · ${state.settings.world}`;
  render();
  renderWatchlist();
  renderUnknown();
}

$('#import-btn').addEventListener('click', async () => {
  const text = $('#paste').value;
  if (!text.trim()) return;

  const report = $('#import-report');
  const result = await api('/api/import', { text });

  if (!result.ok) {
    report.className = 'error';
    report.textContent = `Could not read that. ${result.error} Saw: "${result.preview.slice(0, 80)}…"`;
    return;
  }

  const before = new Set(deals.map((d) => d.listing.fingerprint));
  deals = result.deals;
  unknownItems = result.unknownItems;

  report.className = '';
  report.textContent = [
    `parsed ${result.rowsParsed}`,
    `${result.deals.length} deals`,
    result.rowsFailed ? `${result.rowsFailed} lines unreadable` : null,
    result.unknownItems.length ? `${result.unknownItems.length} without a reference price` : null,
  ].filter(Boolean).join(' · ');

  $('#paste').value = '';
  selected = 0;
  render(new Set(deals.map((d) => d.listing.fingerprint).filter((fp) => !before.has(fp))));
  renderUnknown();
  notify(result.alerts);
  $('#status').textContent = `${deals.length} deals`;
});

$('#settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  const patch = {};
  for (const input of event.target.elements) {
    if (input.name) patch[input.name] = Number(input.value);
  }
  const result = await api('/api/settings', patch);
  deals = result.deals;
  render();
});

$('#deal-rows').addEventListener('click', (event) => {
  const cell = event.target.closest('.route');
  if (!cell) return;
  const i = Number(cell.dataset.i);
  selected = i;
  copyRoute(i);
  chase(i, 'bought');
});

// Give an unmatched item its NPC price inline, then re-rank immediately.
$('#unknown-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-name]');
  if (!button) return;

  const name = button.dataset.name;
  const input = $(`#unknown-list input[data-name="${name}"]`);
  const price = Number(input.value);
  if (!price || price < 1) return;

  const result = await api('/api/item', {
    name, npcSellPrice: price, npcBuyPrice: null,
    sourceUrl: 'entered by hand',
  });

  deals = result.deals;
  unknownItems = unknownItems.filter((n) => n !== name);
  render();
  renderUnknown();
});

$('#watch-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const result = await api('/api/watch', {
    itemName: form.itemName.value.trim(),
    maxBuyPrice: Number(form.maxBuyPrice.value),
    alertOn: 1,
  });
  watchlist = result.watchlist;
  form.reset();
  renderWatchlist();
});

$('#watch-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-remove]');
  if (!button) return;
  const result = await api('/api/watch', { itemName: button.dataset.remove, remove: true });
  watchlist = result.watchlist;
  renderWatchlist();
});

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea')) return;
  if (event.key === 'j') { selected = Math.min(selected + 1, deals.length - 1); render(); }
  else if (event.key === 'k') { selected = Math.max(selected - 1, 0); render(); }
  else if (event.key === 'Enter') { copyRoute(selected); chase(selected, 'bought'); }
  else if (event.key === 'x') { chase(selected, 'ignored'); }
});

if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission();
}

refresh().catch((err) => { $('#status').textContent = `error: ${err.message}`; });
