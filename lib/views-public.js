'use strict';
const { html, raw, esc, money, isEbayUrl } = require('./html');

const SITE = 'Mile High Retro + PC';
const NAV = [
  ['/', 'Home'],
  ['/consoles', 'Available consoles'],
  ['/pc-building', 'PC building'],
  ['/repair', 'Repair services'],
  ['/about', 'About us'],
  ['/contact', 'Contact'],
];
const TOPICS = { console: 'Buying a console', pc: 'A PC build', repair: 'A repair', other: 'Something else' };

// Stepped pixel mountain ridge: heights in "pixels"; tall columns get snow caps.
function ridge() {
  const h = [3,3,4,5,5,7,8,10,9,9,12,14,13,11,10,11,13,15,14,12,9,8,6,5,4,4,6,8,9,11,12,10,8,7,6,5,5,4,3,3];
  const U = 10, H = 16 * U;
  const rects = h.map((n, i) => {
    const y = H - n * U;
    const body = `<rect x="${i * U}" y="${y}" width="${U}" height="${n * U}" fill="#1b2230"/>`;
    const snow = n >= 11 ? `<rect x="${i * U}" y="${y}" width="${U}" height="${Math.min(2, n - 10) * U}" fill="#f7f6f2"/>` : '';
    return body + snow;
  }).join('');
  return raw(`<svg class="ridge" viewBox="0 0 ${h.length * U} ${H}" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`);
}

function layout(ctx, title, body, description) {
  const full = title ? `${title} | ${SITE}` : `${SITE}: retro consoles, custom PCs, repairs`;
  return '<!doctype html>' + html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${full}</title>
<meta name="description" content="${description || 'Tested retro game consoles, custom-built PCs, and repair services from Colorado.'}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;700;800&family=Work+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
${ctx.head ? raw(ctx.head) : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head">
  <a class="brand" href="/">Mile High Retro <span>+ PC</span></a>
  <nav aria-label="Main">
    ${NAV.map(([href, label]) => html`<a href="${href}" ${ctx.path === href ? raw('aria-current="page"') : ''}>${label}</a>`)}
  </nav>
</header>
<main id="main">${body}</main>
<footer class="site-foot">
  <p><strong>${SITE}</strong> &middot; Colorado</p>
  <p><a href="/contact">Send us a message</a></p>
</footer>
</body>
</html>`.s;
}

function listingCard(l) {
  const href = `/listing/${l.id}`;
  return html`<article class="listing">
  <a class="thumb" href="${href}" tabindex="-1" aria-hidden="true">${l.imageUrl
    ? html`<img src="${l.imageUrl}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : html`<span class="noimg"></span>`}</a>
  <div class="listing-body">
    <h3><a href="${href}">${l.title}</a></h3>
    <p class="meta">${[l.platform, l.condition].filter(Boolean).join(', ')}</p>
    ${l.description ? html`<p class="desc">${l.description.length > 140 ? l.description.slice(0, 137) + '...' : l.description}</p>` : ''}
    <p class="price">${l.price != null ? money(l.price) : 'Price on eBay'}</p>
    ${isEbayUrl(l.ebayUrl) ? html`<a class="btn" href="/go/${l.id}" target="_blank" rel="noopener noreferrer nofollow">Buy on eBay<span class="sr"> (opens in a new tab)</span></a>` : ''}
  </div>
</article>`;
}

const listingGrid = (items, empty) => items.length
  ? html`<div class="grid">${items.map(listingCard)}</div>`
  : html`<p class="empty">${empty}</p>`;

function home(ctx) {
  return layout(ctx, '', html`
<section class="hero">
  <div class="hero-copy">
    <h1>Retro consoles, custom PCs, and the repairs to keep them running.</h1>
    <p>Every console is tested before it is listed. Every PC is built and stress-tested by hand.</p>
    <p class="actions"><a class="btn" href="/consoles">Browse consoles</a> <a class="btn ghost" href="/contact?topic=repair">Get a repair quote</a></p>
  </div>
  ${ridge()}
</section>
<section class="wrap">
  <h2>Just listed</h2>
  ${listingGrid(ctx.latest, 'New listings are on the way. Check back soon, or send us a message about what you are hunting for.')}
  ${ctx.latest.length ? html`<p class="more"><a href="/consoles">See all consoles</a></p>` : ''}
</section>
<section class="wrap split">
  <div><h2>Consoles</h2><p>Classic hardware, cleaned, tested, and listed on eBay with honest photos.</p><a href="/consoles">Available consoles</a></div>
  <div><h2>PC building</h2><p>Gaming rigs, emulation boxes, and workstations built around your budget.</p><a href="/pc-building">How builds work</a></div>
  <div><h2>Repairs</h2><p>Consoles, controllers, and desktop PCs diagnosed and fixed.</p><a href="/repair">Repair services</a></div>
</section>`);
}

function consoles(ctx) {
  const tabs = ctx.platforms.length > 1 ? html`<nav class="filters" aria-label="Filter by platform">
    <a href="/consoles" ${!ctx.platform ? raw('aria-current="true"') : ''}>All</a>
    ${ctx.platforms.map(p => html`<a href="/consoles?platform=${encodeURIComponent(p)}" ${ctx.platform === p ? raw('aria-current="true"') : ''}>${p}</a>`)}
  </nav>` : '';
  return layout(ctx, 'Available consoles', html`
<section class="wrap">
  <h1>Available consoles</h1>
  <p class="lede">Each listing links to eBay, where you check out. Looking for something specific? <a href="/contact?topic=console">Tell us</a> and we will watch for it.</p>
  ${tabs}
  ${listingGrid(ctx.items, ctx.platform ? 'Nothing in that platform right now.' : 'No consoles listed at the moment. Send us a message and we will let you know when something comes in.')}
</section>`, 'Tested retro game consoles for sale, listed on eBay.');
}

function listingPage(ctx) {
  const l = ctx.item, sold = l.status === 'sold';
  const url = `${ctx.baseUrl}/listing/${l.id}`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product', name: l.title, description: l.description || l.title,
    image: l.imageUrl || undefined, url,
    offers: l.price != null ? { '@type': 'Offer', price: l.price.toFixed(2), priceCurrency: 'USD', url,
      availability: sold ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock' } : undefined,
  };
  const head = `<link rel="canonical" href="${esc(url)}">\n<meta property="og:type" content="product"><meta property="og:title" content="${esc(l.title)}">` +
    (l.imageUrl ? `<meta property="og:image" content="${esc(l.imageUrl)}">` : '') +
    `\n<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
  const section = l.category === 'pc' ? ['/pc-building', 'PC building'] : ['/consoles', 'Available consoles'];
  const desc = (l.description || `${l.title}, tested and listed on eBay.`).slice(0, 155);
  return layout({ ...ctx, head }, l.title, html`
<section class="wrap detail">
  <p class="crumbs"><a href="/">Home</a> / <a href="${section[0]}">${section[1]}</a></p>
  <div class="detail-grid">
    <div class="detail-img">${l.imageUrl
      ? html`<img src="${l.imageUrl}" alt="${l.title}" referrerpolicy="no-referrer">`
      : html`<span class="noimg" aria-hidden="true"></span>`}</div>
    <div class="detail-info">
      <h1>${l.title}</h1>
      ${sold ? html`<p><span class="soldtag">Sold</span></p>` : ''}
      <p class="meta">${[l.platform, l.condition].filter(Boolean).join(', ')}</p>
      <p class="price big">${l.price != null ? money(l.price) : 'Price on eBay'}</p>
      ${l.description ? html`<p class="desc-full">${l.description}</p>` : ''}
      <p class="actions">${!sold && isEbayUrl(l.ebayUrl)
        ? html`<a class="btn" href="/go/${l.id}" target="_blank" rel="noopener noreferrer nofollow">Buy on eBay<span class="sr"> (opens in a new tab)</span></a>`
        : html`<a class="btn" href="/contact?topic=${l.category === 'pc' ? 'pc' : 'console'}">Ask us to find another</a>`}
        <a class="btn ghost" href="/contact?item=${l.id}">Ask about this item</a></p>
    </div>
  </div>
</section>`, desc);
}

function pcBuilding(ctx) {
  const steps = [
    ['Tell us what you need', 'Budget, the games or software you run, and any parts you already own.'],
    ['We spec the parts', 'You get a parts list with prices before anything is ordered.'],
    ['We build and test', 'Assembly, cable management, and a stress test before it leaves the bench.'],
    ['Hand-off', 'You get the build, the parts list, and notes on how to upgrade it later.'],
  ];
  return layout(ctx, 'PC building', html`
<section class="wrap">
  <h1>PC building</h1>
  <p class="lede">Custom builds for gaming, retro emulation, and everyday work, assembled and tested here.</p>
  <ol class="steps">${steps.map(([t, d]) => html`<li><h3>${t}</h3><p>${d}</p></li>`)}</ol>
  <p class="actions"><a class="btn" href="/contact?topic=pc">Start a build request</a></p>
</section>
<section class="wrap">
  <h2>Ready-to-ship PCs</h2>
  ${listingGrid(ctx.items, 'No pre-built PCs listed right now. A custom build request is the best way to get exactly what you want.')}
</section>`, 'Custom-built gaming, emulation, and workstation PCs.');
}

function repair(ctx) {
  const services = [
    ['Console diagnostics and cleaning', 'We find out why it will not boot, overheats, or glitches, then clean and reassemble it.'],
    ['Power and board repair', 'Failed power supplies, bad capacitors, and damaged traces on retro consoles.'],
    ['Controller and port repair', 'Drifting sticks, worn buttons, and loose or damaged ports.'],
    ['PC diagnostics and upgrades', 'Slow, noisy, or not starting? We test, fix, and upgrade desktops.'],
  ];
  return layout(ctx, 'Repair services', html`
<section class="wrap">
  <h1>Repair services</h1>
  <p class="lede">Send us the symptoms and the model. We reply with what we think is wrong and a quote after diagnosis.</p>
  <dl class="services">${services.map(([t, d]) => html`<div><dt>${t}</dt><dd>${d}</dd></div>`)}</dl>
  <p class="actions"><a class="btn" href="/contact?topic=repair">Request a repair quote</a></p>
</section>`, 'Retro console and PC repair.');
}

function about(ctx) {
  return layout(ctx, 'About us', html`
<section class="wrap prose">
  <h1>About us</h1>
  <p>Mile High Retro + PC sells and repairs the hardware we grew up on, and builds the PCs people use now.</p>
  <p>We test everything before it is listed, describe what we find honestly, and fix what we can. If something is sold as working, it works.</p>
  <p>Questions about a console, a build, or a repair? <a href="/contact">Send us a message</a>.</p>
</section>`);
}

function contact(ctx) {
  const f = ctx.form || {};
  const err = field => ctx.errors && ctx.errors[field] ? html`<span class="field-error" id="${field}-err">${ctx.errors[field]}</span>` : '';
  const bad = field => ctx.errors && ctx.errors[field] ? raw(`aria-invalid="true" aria-describedby="${field}-err"`) : '';
  return layout(ctx, 'Contact', html`
<section class="wrap narrow">
  <h1>Contact</h1>
  ${ctx.sent ? html`<p class="notice ok" role="status">Message sent. We will reply by email.</p>` : ''}
  ${ctx.error ? html`<p class="notice bad" role="alert">${ctx.error}</p>` : ''}
  <form method="post" action="/contact" class="form" novalidate>
    <label>Your name ${err('name')}<input name="name" value="${f.name || ''}" maxlength="100" required autocomplete="name" ${bad('name')}></label>
    <label>Email ${err('email')}<input name="email" type="email" value="${f.email || ''}" maxlength="200" required autocomplete="email" ${bad('email')}></label>
    <label>What is this about?
      <select name="topic">${Object.entries(TOPICS).map(([k, v]) => html`<option value="${k}" ${f.topic === k ? raw('selected') : ''}>${v}</option>`)}</select>
    </label>
    <label>Message ${err('message')}<textarea name="message" rows="7" maxlength="5000" required ${bad('message')}>${f.message || ''}</textarea></label>
    <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <button class="btn" type="submit">Send message</button>
  </form>
</section>`, 'Contact Mile High Retro + PC about consoles, builds, and repairs.');
}

function notFound(ctx) {
  return layout(ctx, 'Page not found', html`<section class="wrap"><h1>Page not found</h1><p>That page does not exist. <a href="/">Go to the home page</a>.</p></section>`);
}

module.exports = { home, consoles, listingPage, pcBuilding, repair, about, contact, notFound, TOPICS };
