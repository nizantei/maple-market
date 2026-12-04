import { createHash } from 'node:crypto';

const norm = (v) =>
  v === null || v === undefined
    ? ''
    : String(v).trim().toLowerCase().replace(/\s+/g, ' ');

// Identity of a listing. Excludes quantity and seenAt on purpose: the same shop
// row seen again, or partially sold, is still the same listing.
export function fingerprint(listing) {
  const parts = [
    norm(listing.itemName),
    norm(listing.price),
    norm(listing.world),
    norm(listing.channel),
    norm(listing.fmRoom),
    norm(listing.shopName),
    norm(listing.seller),
  ];
  return createHash('md5').update(parts.join('\u0000')).digest('hex').slice(0, 32);
}
