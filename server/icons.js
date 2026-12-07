import { readFileSync } from 'node:fs';

// Maps an item name to a maplestory.io icon id, so the page can show the real
// item sprite. The map is built once from maplestory.io's public item list,
// which is the same icon source NiaDB credits.
//
// Coverage is good but not complete: MapleStory Classic renamed some items,
// scrolls especially, so a miss is expected and the page falls back to a
// coloured badge rather than a broken image.

const key = (name) => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// "Arrows for Bows" is "Arrow for Bow" in the icon list.
const singular = (k) => k.split(' ').map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)).join(' ');

// Classic names scrolls by tier; the icon list names them by success rate.
// "Overall Armor DEF Scroll: Intermediate" is "scroll for overall armor for def 60%".
const SCROLL_TIERS = { lesser: '100', intermediate: '60', greater: '10', chaos: '10' };
// Classic calls some slots something else than the icon list does.
const SLOT_ALIASES = {
  hat: ['helmet'],
  topwear: ['top', 'overall armor'],
  bottomwear: ['bottom'],
  'pet equip': ['pet equip.'],
  shoes: ['shoe'],
  gloves: ['glove'],
};
const STAT_ALIASES = {
  'magic attack': ['magic att', 'm. att', 'matt', 'magic attack'],
  attack: ['att', 'attack', 'weapon att'],
  accuracy: ['acc', 'accuracy'],
  'magic def': ['magic def'],
  def: ['def', 'weapon def'],
};

function scrollCandidates(k) {
  const m = /^(.+?)\s+scroll:\s*([a-z]+)$/.exec(k);
  if (!m) return [];

  const pct = SCROLL_TIERS[m[2]];
  if (!pct) return [];

  // Nothing marks where the slot ends and the stat begins, and both can be
  // more than one word ("pet equip jump", "overall armor def"). Every split is
  // offered and the icon list decides which one is real.
  const words = m[1].replace(/\./g, '').split(/\s+/);
  const out = [];

  for (let i = 1; i < words.length; i += 1) {
    const slot = words.slice(0, i).join(' ');
    const stat = words.slice(i).join(' ');

    const slots = [
      slot,
      slot.replace(/^(one|two)-handed /, ''),
      ...(SLOT_ALIASES[slot] ?? []),
    ];
    for (const s of new Set(slots)) {
      for (const st of STAT_ALIASES[stat] ?? [stat]) {
        out.push(`scroll for ${s} for ${st} ${pct}%`);
      }
    }
  }

  return out;
}

export function loadIcons(file) {
  let names = {};
  let template = 'https://maplestory.io/api/GMS/255/item/{id}/icon';

  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    names = data.names ?? {};
    template = data.iconUrl ?? template;
  } catch (err) {
    console.warn(`No item icons loaded (${err.message}). Cards will use badges.`);
  }

  const cache = new Map();

  function iconIdFor(name) {
    const k = key(name);
    if (cache.has(k)) return cache.get(k);

    // Exact name, then a Classic scroll name rewritten the way the icon list
    // spells it, then the singular form, then the name minus a parenthetical.
    let id = names[k] ?? null;

    if (id === null) {
      for (const candidate of scrollCandidates(k)) {
        if (names[candidate] !== undefined) { id = names[candidate]; break; }
      }
    }

    if (id === null) {
      id = names[singular(k)] ?? names[k.replace(/\s*\(.*\)\s*/g, ' ').trim()] ?? null;
    }

    cache.set(k, id);
    return id;
  }

  return {
    iconIdFor,
    iconUrlFor: (name) => {
      const id = iconIdFor(name);
      return id === null ? null : template.replace('{id}', String(id));
    },
    size: Object.keys(names).length,
  };
}
