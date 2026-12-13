'use strict';
// Carrier detection, tracking links and status labels. No network calls.
const CARRIERS = { usps: 'USPS', ups: 'UPS', fedex: 'FedEx', dhl: 'DHL', amazon: 'Amazon', other: 'Other' };
const STATUS = {
  pending: 'Not shipped yet', shipped: 'Shipped', in_transit: 'In transit',
  out_for_delivery: 'Out for delivery', delivered: 'Delivered', exception: 'Problem',
};
const OPEN = ['pending', 'shipped', 'in_transit', 'out_for_delivery', 'exception'];

const cleanNumber = s => String(s ?? '').replace(/[\s-]+/g, '').toUpperCase().slice(0, 40);
const validNumber = s => /^[A-Z0-9]{6,40}$/.test(s);

// Best guess from the number's shape; the person can always override it.
function detectCarrier(raw) {
  const n = cleanNumber(raw);
  if (/^1Z[0-9A-Z]{16}$/.test(n)) return 'ups';
  if (/^TBA\d{9,15}$/.test(n)) return 'amazon';
  if (/^[A-Z]{2}\d{9}US$/.test(n) || /^(9[2345]|82)\d{18,20}$/.test(n) || /^(420\d{5})?9[2345]\d{20}$/.test(n)) return 'usps';
  if (/^\d{12}$/.test(n) || /^\d{15}$/.test(n) || /^96\d{20}$/.test(n)) return 'fedex';
  if (/^\d{10}$/.test(n) || /^JD\d{18}$/.test(n)) return 'dhl';
  return 'other';
}

// eBay's shippingCarrierCode is free-ish text ("USPS", "UPS", "FEDEX", "FedEx_Ground", ...).
function carrierFromEbay(code, number) {
  const c = String(code || '').toUpperCase();
  if (c.includes('USPS')) return 'usps';
  if (c.includes('UPS')) return 'ups';
  if (c.includes('FEDEX')) return 'fedex';
  if (c.includes('DHL')) return 'dhl';
  return detectCarrier(number);
}

function trackUrl(carrier, number) {
  const n = encodeURIComponent(cleanNumber(number));
  switch (carrier) {
    case 'usps': return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
    case 'ups': return `https://www.ups.com/track?tracknum=${n}`;
    case 'fedex': return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    case 'dhl': return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`;
    default: return `https://www.17track.net/en/track?nums=${n}`; // carrier-agnostic fallback
  }
}

// Pull high-confidence tracking numbers out of pasted text (shipping emails, order pages).
// Deliberately skips bare 10-15 digit numbers (order numbers look identical); add those by hand.
function extractTracking(text) {
  const t = String(text || '').toUpperCase();
  const pats = [/\b1Z[0-9A-Z]{16}\b/g, /\bTBA\d{9,15}\b/g, /\b(?:92|93|94|95)\d{18,24}\b/g, /\b96\d{20}\b/g, /\b[A-Z]{2}\d{9}US\b/g];
  const seen = new Set(), out = [];
  for (const re of pats) for (const m of t.matchAll(re)) { if (!seen.has(m[0])) { seen.add(m[0]); out.push({ number: m[0], carrier: detectCarrier(m[0]) }); } }
  return out.slice(0, 20);
}

module.exports = { extractTracking, CARRIERS, STATUS, OPEN, cleanNumber, validNumber, detectCarrier, carrierFromEbay, trackUrl };