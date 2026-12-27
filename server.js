import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeStream, safeFetch, UnsafeUrlError, DEFAULT_UA } from './lib/probe.mjs';
import { parseM3U, toChannels } from './lib/m3u.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '12mb' }));

// Yerel gelistirmede tum paneli ve /tv/ altini sun (sunucu dosyalarini gizle)
if (!process.env.VERCEL) {
  const BLOCKED_LOCAL = /^\/(?:api|lib|scripts|bildirim|node_modules)(?:\/|$)|^\/(?:server\.js|package(?:-lock)?\.json|baslat\.bat|README\.md|\.(?:gitignore|vercelignore))$/i;
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    if (BLOCKED_LOCAL.test(req.path)) return res.status(404).send('Not found');
    next();
  });
  app.use(express.static(__dirname));
  app.use('/tv/vendor/hls', express.static(path.join(__dirname, 'node_modules/hls.js/dist')));
}

const PROXY = '/api/proxy';
const ALLOWED_ORIGIN_RE = /^https:\/\/aile-paneli\.vercel\.app$|^https:\/\/aile-paneli-tv\.onrender\.com$|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', 'content-length, content-range, accept-ranges, etag, last-modified');
    res.setHeader('Vary', 'Origin');
  }
}

// Vercel'deki TV sayfasi Render'a cross-origin istek atar: tum /api yollarinda CORS.
app.use('/api', applyCors);
app.options('/api/*', (req, res) => {
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.status(204).end();
});

/* ---------------------------- yardimcilar ---------------------------- */

// Proxy uzerinden tasinmasina izin verilen ek header'lar
const ALLOWED_HEADERS = ['referer', 'origin', 'user-agent', 'cookie', 'authorization'];

function decodeHeaders(h) {
  if (!h || typeof h !== 'string') return {};
  try {
    const obj = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (ALLOWED_HEADERS.includes(k.toLowerCase()) && typeof v === 'string' && v.length < 4096) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Goreli/absolute bir medya URL'sini proxy uzerinden gecirir (header'lari da tasir). */
function toProxy(url, base, h) {
  let abs = url;
  try {
    abs = new URL(url, base).toString();
  } catch {
    /* oldugu gibi birak */
  }
  return `${PROXY}?url=${encodeURIComponent(abs)}${h ? `&h=${h}` : ''}`;
}

/** m3u8 icindeki tum alt URL'leri (segment, alt playlist, anahtar, init) proxy'ye cevirir. */
function rewritePlaylist(text, base, h) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="${toProxy(u, base, h)}"`);
      }
      return toProxy(t, base, h);
    })
    .join('\n');
}

/** Bir sayfadan ilk m3u8 adresini cikarir (token'li / JS oynaticilar icin, orn. NOW). */
const M3U8_RE = /https?:\/\/[^\s"'`<>\\)]+?\.m3u8[^\s"'`<>\\)]*/gi;

async function resolvePage(pageUrl) {
  const r = await safeFetch(pageUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'tr,en;q=0.8', Accept: 'text/html,*/*' },
    timeoutMs: 15000,
  });
  const html = await r.text();
  const found = [...html.matchAll(M3U8_RE)].map((m) => m[0].replace(/&amp;/g, '&'));
  return found[0] || null;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      for (;;) {
        const idx = i++;
        if (idx >= items.length) return;
        try {
          out[idx] = await fn(items[idx], idx);
        } catch (e) {
          out[idx] = { ok: false, reason: 'error', text: String(e?.message || e) };
        }
      }
    })
  );
  return out;
}

/* ------------------------------- proxy ------------------------------- */

app.get('/api/proxy', async (req, res) => {
  const pageParam = typeof req.query.page === 'string' ? req.query.page : '';
  let raw = req.query.url;

  // Sayfadan coz: token'li / JS oynaticilar icin (orn. NOW)
  if (pageParam) {
    if (!/^https?:\/\//i.test(pageParam)) return res.status(400).type('text/plain').send('gecersiz page');
    try {
      raw = await resolvePage(pageParam);
    } catch (e) {
      const status = e instanceof UnsafeUrlError ? 403 : 502;
      return res.status(status).type('text/plain').send('Sayfa cozulemedi: ' + (e?.message || e));
    }
    if (!raw) return res.status(502).type('text/plain').send('Sayfada yayin adresi bulunamadi');
  }

  if (typeof raw !== 'string' || !raw) return res.status(400).type('text/plain').send('url parametresi yok');

  let target;
  try {
    target = new URL(raw);
  } catch {
    return res.status(400).type('text/plain').send('gecersiz url');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return res.status(400).type('text/plain').send('desteklenmeyen protokol');
  }

  const hParam = typeof req.query.h === 'string' ? req.query.h : '';
  const extra = decodeHeaders(hParam);

  const headers = {
    'User-Agent': DEFAULT_UA,
    Accept: '*/*',
    'Accept-Language': 'tr,en;q=0.8',
    ...extra,
  };
  if (req.headers.range) headers.Range = req.headers.range;

  try {
    let upstream = await safeFetch(target.toString(), { headers, timeoutMs: 25000 });

    // 401/403 -> kaynagin kendi adresini Referer/Origin yaparak tekrar dene
    if ((upstream.status === 401 || upstream.status === 403) && !extra.Referer && !extra.referer) {
      const o = new URL(upstream.url || target.toString()).origin;
      upstream = await safeFetch(target.toString(), {
        headers: { ...headers, Referer: o + '/', Origin: o },
        timeoutMs: 25000,
      });
    }

    const finalUrl = upstream.url || raw;
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    const looksPlaylist =
      ct.includes('mpegurl') || /\.m3u8?(\?|#|$)/i.test(finalUrl) || /\.m3u8?$/i.test(target.pathname);

    res.setHeader('Cache-Control', 'no-store');

    if (looksPlaylist) {
      const text = await upstream.text();
      if (text.includes('#EXTM3U')) {
        res.status(200).setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        return res.send(rewritePlaylist(text, finalUrl, hParam));
      }
      return res
        .status(upstream.status || 502)
        .type('text/plain')
        .send((text || '').slice(0, 300) || 'playlist alinamadi');
    }

    if (!upstream.ok) {
      return res.status(upstream.status).type('text/plain').send(`kaynak hata verdi (${upstream.status})`);
    }

    res.status(upstream.status);
    if (ct) res.setHeader('Content-Type', ct);
    for (const h of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    const status = err instanceof UnsafeUrlError ? 403 : 502;
    res
      .status(status)
      .type('text/plain')
      .send('Proxy hatasi: ' + (err && err.message ? err.message : String(err)));
  }
});

/* --------------------------- adres cozme ----------------------------- */

// Token'li / JS oynaticilarin sayfasindan guncel m3u8 adresini cikarir.
// Oynatma sirasinda token yenilemek icin kullanilir (orn. NOW).
app.get('/api/resolve', async (req, res) => {
  const page = typeof req.query.page === 'string' ? req.query.page : '';
  if (!/^https?:\/\//i.test(page)) return res.status(400).json({ ok: false, text: 'gecersiz page' });
  try {
    const url = await resolvePage(page);
    if (!url) return res.json({ ok: false, text: 'Sayfada yayin adresi bulunamadi.' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, url });
  } catch (e) {
    const status = e instanceof UnsafeUrlError ? 403 : 502;
    res.status(status).json({ ok: false, text: 'Sayfa cozulemedi: ' + (e?.message || e) });
  }
});

/* ------------------------------ teshis ------------------------------- */

app.get('/api/probe', async (req, res) => {
  let raw = req.query.url;
  const pageParam = typeof req.query.page === 'string' ? req.query.page : '';
  if (pageParam && /^https?:\/\//i.test(pageParam)) {
    try {
      raw = await resolvePage(pageParam);
    } catch (e) {
      if (e instanceof UnsafeUrlError) return res.status(403).json({ ok: false, reason: 'blocked', text: e.message });
      raw = null;
    }
    if (!raw) return res.json({ ok: false, reason: 'notfound', text: 'Sayfada yayin adresi bulunamadi.' });
  }
  if (typeof raw !== 'string' || !raw) return res.status(400).json({ ok: false, reason: 'badurl', text: 'url yok' });
  const extra = decodeHeaders(typeof req.query.h === 'string' ? req.query.h : '');
  const result = await probeStream(raw, { headers: extra, timeoutMs: 25000 });
  res.json(result);
});

app.post('/api/probe-batch', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 500) : [];
  const results = await mapPool(items, 8, async (it) => {
    let url = it.url;
    if (it.resolve && /^https?:\/\//i.test(it.resolve)) {
      try {
        url = await resolvePage(it.resolve);
      } catch (e) {
        if (e instanceof UnsafeUrlError) return { id: it.id, ok: false, reason: 'blocked', text: e.message };
        url = null;
      }
    }
    const r = url
      ? await probeStream(url, { headers: it.headers || {}, timeoutMs: 25000 })
      : { ok: false, reason: 'notfound', text: 'Yayin adresi cozulemedi.' };
    return { id: it.id, ...r };
  });
  res.json({ results });
});

/* --------------------------- m3u ice aktarma -------------------------- */

async function loadPlaylist(req, res) {
  const url = req.body?.url || req.query?.url;
  const content = req.body?.content;

  let text = '';
  try {
    if (typeof content === 'string' && content.includes('#EXTM3U')) {
      text = content;
    } else if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      const r = await safeFetch(url, { headers: { Accept: '*/*' }, timeoutMs: 20000 });
      if (!r.ok) return res.status(502).json({ error: `Liste indirilemedi (HTTP ${r.status}).` });
      text = await r.text();
    } else {
      return res.status(400).json({ error: 'Bir liste URL\u2019si veya m3u icerigi gerekli.' });
    }
  } catch (e) {
    const status = e instanceof UnsafeUrlError ? 403 : 502;
    return res.status(status).json({ error: 'Liste alinamadi: ' + (e?.message || e) });
  }

  if (!text.includes('#EXTM3U')) return res.status(400).json({ error: 'Gecerli bir m3u listesi degil.' });

  const channels = toChannels(parseM3U(text));
  res.json({ count: channels.length, channels });
}

app.get('/api/playlist', loadPlaylist);
app.post('/api/playlist', loadPlaylist);

/* ------------------------------- baslat ------------------------------ */

// Vercel serverless:Express app'i disari aktarilir, listen yapilmaz.
export default app;

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log('');
    console.log('  📺  TV calisiyor');
    console.log(`      Bilgisayar : http://localhost:${PORT}`);
    console.log(`      Telefon    : http://<bu-bilgisayarin-IP-adresi>:${PORT}`);
    console.log('');
  });
}
