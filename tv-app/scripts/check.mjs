// Yayin dogrulama araci.
//   node scripts/check.mjs                        -> data/channels.json icindekiler
//   node scripts/check.mjs liste.m3u              -> yerel m3u dosyasi
//   node scripts/check.mjs https://site/list.m3u  -> uzak m3u
//   ... + eslesme filtresi:  node scripts/check.mjs liste.m3u TRT
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeStream, DEFAULT_UA } from '../lib/probe.mjs';
import { parseM3U, toChannels } from '../lib/m3u.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const target = process.argv[2];
const filter = (process.argv[3] || '').toLowerCase();

async function loadChannels() {
  if (target && /^https?:\/\//i.test(target)) {
    const r = await fetch(target, { headers: { 'User-Agent': DEFAULT_UA } });
    return toChannels(parseM3U(await r.text()));
  }
  if (target && /\.m3u8?$/i.test(target)) {
    return toChannels(parseM3U(readFileSync(target, 'utf8')));
  }
  const data = JSON.parse(readFileSync(path.join(__dirname, '..', 'data', 'channels.json'), 'utf8'));
  return data.channels;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const idx = i++;
        if (idx >= items.length) return;
        out[idx] = await fn(items[idx], idx);
      }
    })
  );
  return out;
}

const M3U8_RE = /https?:\/\/[^\s"'`<>\\\\)]+?\.m3u8[^\s"'`<>\\\\)]*/gi;

/** Sayfadan ilk m3u8 adresini cikarir (token'li / JS oynaticilar icin, orn. NOW). */
async function resolvePage(pageUrl) {
  const r = await fetch(pageUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'tr,en;q=0.8', Accept: 'text/html,*/*' },
    redirect: 'follow',
  });
  const html = await r.text();
  const found = [...html.matchAll(M3U8_RE)].map((m) => m[0].replace(/&amp;/g, '&'));
  return found[0] || null;
}

const all = await loadChannels();
const list = filter ? all.filter((c) => (c.name || '').toLowerCase().includes(filter)) : all;

console.log(`\n${list.length} kanal test ediliyor...\n`);

const results = await mapPool(list, 8, async (ch) => {
  if (ch.youtube) {
    try {
      const watch = 'https://www.youtube.com/watch?v=' + encodeURIComponent(ch.youtube);
      const yr = await fetch('https://www.youtube.com/oembed?url=' + encodeURIComponent(watch) + '&format=json');
      const d = await yr.json();
      return {
        ch,
        r: yr.ok && d.title
          ? { ok: true, reason: 'youtube', text: 'Resmi YouTube canli yayini: ' + d.title }
          : { ok: false, reason: 'notfound', text: 'YouTube videosu bulunamadi.' },
      };
    } catch {
      return { ch, r: { ok: false, reason: 'timeout', text: 'YouTube kontrol edilemedi.' } };
    }
  }
  let url = ch.url;
  if (ch.resolve) {
    try { url = await resolvePage(ch.resolve); } catch { url = null; }
  }
  const r = url ? await probeStream(url, { headers: ch.headers || {} }) : { ok: false, reason: 'notfound', text: 'Sayfada yayin adresi bulunamadi.' };
  return { ch, r };
});

let okCount = 0;
for (const { ch, r } of results) {
  if (r.ok) okCount++;
  console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${String(ch.name).slice(0, 34).padEnd(34)} ${r.ok ? r.text : '[' + r.reason + '] ' + r.text}`);
  if (!r.ok) console.log(`     ${ch.url || ch.resolve || (ch.youtube ? 'youtube:' + ch.youtube : '')}`);
}

console.log(`\nSonuc: ${okCount}/${results.length} calisiyor\n`);
