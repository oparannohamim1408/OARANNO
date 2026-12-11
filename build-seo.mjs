// Builds one static page per product (p/<name>-<id>.html) and sitemap.xml, so Google can find every product.
// It reads the public product list from Firestore. No packages needed (Node 18 or newer).
//
// Run by the GitHub Action in .github/workflows/seo.yml. To try it on your own computer:  node build-seo.mjs
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PROJECT = 'oparanno';
const API_KEY = 'AIzaSyBqtmeNjKlMA9Bllps7SYp2X2c-9hSoEAY'; // the public web key already inside index.html
const BASE = 'https://oparannohamim1408.github.io/OARANNO/'; // the address of the shop (with the final slash)
const OUT = process.env.OUT_DIR || '.';
const SHOP = 'OPARANNO';

// ---------- read the products ----------
function decode(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  return null;
}
function decodeFields(f) {
  const o = {};
  for (const k of Object.keys(f)) o[k] = decode(f[k]);
  return o;
}
async function loadProducts() {
  if (process.env.SEO_MOCK) return JSON.parse(await readFile(process.env.SEO_MOCK, 'utf8'));
  const list = [];
  let token = '';
  do {
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/products?pageSize=300&key=${API_KEY}` + (token ? `&pageToken=${encodeURIComponent(token)}` : '');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not read products (${res.status}): ${await res.text()}`);
    const data = await res.json();
    for (const d of data.documents || []) list.push({ id: d.name.split('/').pop(), ...decodeFields(d.fields || {}) });
    token = data.nextPageToken || '';
  } while (token);
  return list;
}

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-US');
const price = (p) => (typeof p.offer === 'number' && p.offer >= 0 ? p.offer : Number(p.retail) || 0); // same rule as the shop
function slug(name) {
  const s = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return s || 'product';
}
function shorten(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

// A picture is either a web address, or a picture saved inside the product (data:image/...). The second kind is
// written to p/img/ so that Google and WhatsApp/Facebook get a real picture address.
async function savePicture(p, file) {
  const src = p.photo || (Array.isArray(p.photos) && p.photos[0]) || '';
  if (!src) return '';
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(src);
  if (!m) return /^https?:\/\//.test(src) ? src : '';
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  await writeFile(path.join(OUT, 'p', 'img', `${file}.${ext}`), Buffer.from(m[2].replace(/\s/g, ''), 'base64'));
  return `${BASE}p/img/${file}.${ext}`;
}

function pageHtml(p, file, image) {
  const url = `${BASE}p/${file}.html`;
  const shop = `${BASE}?p=${encodeURIComponent(p.id)}`;
  const pr = price(p);
  const inStock = p.stock !== 'out';
  const title = `${p.name}${p.note ? ' ' + p.note : ''} – ${money(pr)} | ${SHOP}`;
  const desc = shorten(p.description, 155) || `Buy ${p.name} online from ${SHOP} in Dhaka. Price ${money(pr)}. Order on WhatsApp or online.`;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: shorten(p.description, 500) || desc,
    ...(image ? { image: [image] } : {}),
    sku: p.id,
    ...(p.category ? { category: p.category } : {}),
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'BDT',
      price: String(pr),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: SHOP }
    }
  };
  const paras = String(p.description || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#C20019">
<meta property="og:type" content="product">
<meta property="og:site_name" content="${SHOP}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n` : ''}<meta property="product:price:amount" content="${pr}">
<meta property="product:price:currency" content="BDT">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${BASE}icon-192.png" sizes="192x192" type="image/png">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<style>
body{margin:0;font-family:Roboto,Arial,sans-serif;color:#222;background:#fff;line-height:1.5}
header{background:#C20019;padding:14px 16px}
header a{color:#fff;text-decoration:none;font:700 1.4rem Georgia,serif;letter-spacing:.04em}
main{max-width:640px;margin:0 auto;padding:16px}
img{display:block;width:100%;height:auto;border-radius:14px;background:#f4eeee}
h1{font-size:1.4rem;margin:14px 0 4px}
.price{font-size:1.5rem;font-weight:700;color:#C20019;margin:0 0 4px}
.note{color:#777;margin:0 0 12px}
.btn{display:block;text-align:center;background:#C20019;color:#fff;text-decoration:none;font-weight:700;border-radius:999px;padding:14px;margin:18px 0 10px}
.more{text-align:center}
.more a{color:#C20019}
</style>
</head>
<body>
<header><a href="${BASE}">${SHOP}</a></header>
<main>
${image ? `<img src="${esc(image)}" alt="${esc(p.name)}" width="640" height="640">\n` : ''}<h1>${esc(p.name)}</h1>
<p class="price">${money(pr)}</p>
<p class="note">${p.note ? esc(p.note) + ' · ' : ''}${inStock ? 'In stock' : 'Out of stock'}</p>
${paras}
<a class="btn" href="${esc(shop)}">${inStock ? 'Order on ' + SHOP : 'See it on ' + SHOP}</a>
<p class="more"><a href="${BASE}">See all gifts and products</a></p>
</main>
</body>
</html>
`;
}

// ---------- build ----------
const all = await loadProducts();
// Only products customers can see: not hidden from the normal shop, and not a size/colour variant of another product.
const products = all.filter((p) => p.name && !p.hideNormal && !p.parent && Number(p.retail) > 0);
await rm(path.join(OUT, 'p'), { recursive: true, force: true });
await mkdir(path.join(OUT, 'p', 'img'), { recursive: true });

const used = new Set();
const urls = [];
for (const p of products) {
  let file = `${slug(p.name)}-${p.id.slice(0, 8).toLowerCase()}`;
  if (used.has(file)) file = `${slug(p.name)}-${p.id.toLowerCase()}`;
  used.add(file);
  const image = await savePicture(p, file);
  await writeFile(path.join(OUT, 'p', `${file}.html`), pageHtml(p, file, image));
  urls.push(`${BASE}p/${file}.html`);
}

const today = new Date().toISOString().slice(0, 10);
const entry = (loc, pri) => `  <url><loc>${esc(loc)}</loc><lastmod>${today}</lastmod><priority>${pri}</priority></url>`;
await writeFile(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[entry(BASE, '1.0'), ...urls.map((u) => entry(u, '0.8'))].join('\n')}\n</urlset>\n`);
console.log(`Done: ${products.length} product pages (of ${all.length} products) and sitemap.xml`);
