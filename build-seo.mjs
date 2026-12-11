// Builds one page per product (p/<name>-<id>.html) and sitemap.xml, so Google can find every product.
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

// Each product page is a copy of the shop itself (index.html) with this product's title, description, picture and price
// in the page head. So Google shows the product, and a visitor who clicks it lands in the real shop, on that product.
function swap(html, pattern, replacement, label) {
  if (!pattern.test(html)) throw new Error(`index.html has changed: could not find ${label}. Update build-seo.mjs.`);
  return html.replace(pattern, () => replacement);
}
function pageHtml(template, p, file, image) {
  const url = `${BASE}p/${file}.html`;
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
  const meta = (attr, name, value) => `<meta content="${esc(value)}" ${attr}="${name}"/>`;
  let h = template;
  h = swap(h, /<head>/, `<head>\n<base href="${BASE}">`, '<head>');
  h = swap(h, /<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`, '<title>');
  h = swap(h, /<meta\s+content="[^"]*"\s+name="description"\s*\/?>/, meta('name', 'description', desc), 'description');
  h = swap(h, /<meta\s+content="[^"]*"\s+property="og:type"\s*\/?>/, meta('property', 'og:type', 'product'), 'og:type');
  h = swap(h, /<meta\s+content="[^"]*"\s+property="og:title"\s*\/?>/, meta('property', 'og:title', title), 'og:title');
  h = swap(h, /<meta\s+content="[^"]*"\s+property="og:description"\s*\/?>/, meta('property', 'og:description', desc), 'og:description');
  h = swap(h, /<meta\s+content="[^"]*"\s+property="og:url"\s*\/?>/, meta('property', 'og:url', url), 'og:url');
  if (image) {
    h = swap(h, /<meta\s+content="[^"]*"\s+property="og:image"\s*\/?>/, meta('property', 'og:image', image), 'og:image');
    h = h.replace(/<meta\s+content="[^"]*"\s+property="og:image:(?:width|height)"\s*\/?>\s*/g, '');
  }
  h = swap(h, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${esc(url)}">`, 'canonical link');
  h = swap(h, /<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`, 'JSON-LD');
  h = swap(h, /<\/head>/, `${meta('property', 'product:price:amount', String(pr))}\n${meta('property', 'product:price:currency', 'BDT')}\n<script>window.OPR_PRODUCT=${JSON.stringify(p.id).replace(/</g, '\\u003c')};</script>\n</head>`, '</head>');
  const paras = String(p.description || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join('');
  const plain = `<noscript><div style="max-width:640px;margin:0 auto;padding:16px;font-family:Arial,sans-serif">${image ? `<img src="${esc(image)}" alt="${esc(p.name)}" style="width:100%;height:auto">` : ''}<h1>${esc(p.name)}</h1><p><b>${money(pr)}</b> · ${inStock ? 'In stock' : 'Out of stock'}</p>${paras}<p><a href="${BASE}">${SHOP}: gifts, perfumes and more</a></p></div></noscript>`;
  h = swap(h, /<body[^>]*>/, (m) => m, '<body>');
  return h.replace(/<body[^>]*>/, (m) => m + '\n' + plain);
}

// ---------- build ----------
const all = await loadProducts();
// Only products customers can see: not hidden from the normal shop, and not a size/colour variant of another product.
const template = await readFile(process.env.TEMPLATE || 'index.html', 'utf8');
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
  await writeFile(path.join(OUT, 'p', `${file}.html`), pageHtml(template, p, file, image));
  urls.push(`${BASE}p/${file}.html`);
}

const today = new Date().toISOString().slice(0, 10);
const entry = (loc, pri) => `  <url><loc>${esc(loc)}</loc><lastmod>${today}</lastmod><priority>${pri}</priority></url>`;
await writeFile(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[entry(BASE, '1.0'), ...urls.map((u) => entry(u, '0.8'))].join('\n')}\n</urlset>\n`);
console.log(`Done: ${products.length} product pages (of ${all.length} products) and sitemap.xml`);
