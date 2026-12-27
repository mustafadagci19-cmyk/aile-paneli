// Yayin saglik kontrolu: master -> variant -> segment zincirini gercekten indirir.
import dns from 'node:dns/promises';
import net from 'node:net';

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export class UnsafeUrlError extends Error {
  constructor(message, code = 'SSRF_BLOCKED') {
    super(message);
    this.name = 'UnsafeUrlError';
    this.code = code;
  }
}

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function isPrivateIp(rawIp) {
  const ip = String(rawIp || '').split('%')[0].toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver !== 6) return true;
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (net.isIP(tail) === 4) return isPrivateIpv4(tail);
    const hex = tail.split(':');
    if (hex.length === 2) {
      const hi = parseInt(hex[0], 16);
      const lo = parseInt(hex[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        return isPrivateIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
    }
    return true;
  }
  if (/^(fc|fd|ff)/.test(ip)) return true;
  if (/^fe[89ab]/.test(ip)) return true;
  return false;
}

/** URL'nin sadece dis/genel HTTP(S) hedeflerine gitmesini dogrular (SSRF korumasi). */
export async function assertPublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError('Geçersiz URL.', 'BAD_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError('Sadece http/https desteklenir.', 'BAD_PROTOCOL');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || /\.(localhost|local|internal)$/.test(hostname)) {
    throw new UnsafeUrlError('Yerel adreslere erişim engellendi.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new UnsafeUrlError('Özel/yerel IP adresine erişim engellendi.');
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new UnsafeUrlError('Özel/yerel IP adresine erişim engellendi.');
  }
  return parsed;
}

/** Yonlendirmeleri de SSRF kontrolunden geciren guvenli fetch. */
export async function safeFetch(rawUrl, { headers = {}, timeoutMs = 25000, maxRedirects = 5 } = {}) {
  let cur = String(rawUrl);
  let curHeaders = { 'User-Agent': DEFAULT_UA, Accept: '*/*', ...headers };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = await assertPublicUrl(cur);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(parsed, {
        headers: curHeaders,
        signal: ctrl.signal,
        redirect: 'manual',
      });
    } finally {
      clearTimeout(t);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      const next = new URL(loc, parsed);
      if (next.origin !== parsed.origin) {
        const cleaned = {};
        for (const [k, v] of Object.entries(curHeaders)) {
          if (k.toLowerCase() !== 'authorization' && k.toLowerCase() !== 'cookie') cleaned[k] = v;
        }
        curHeaders = cleaned;
      }
      cur = next.toString();
      continue;
    }
    return res;
  }
  throw new UnsafeUrlError('Çok fazla yönlendirme.', 'TOO_MANY_REDIRECTS');
}

const host = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '?';
  }
};

export function classifyError(err) {
  if (err instanceof UnsafeUrlError) return { reason: 'blocked', text: err.message };
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.cause?.message || err?.message || err);
  const both = code + ' ' + msg;

  if (/ENOTFOUND|EAI_AGAIN/.test(both) || /getaddrinfo|not known|name not resolved/i.test(both))
    return { reason: 'dns', text: 'Alan adı çözülemedi (DNS) — adres yanlış veya alan adı kapanmış.' };
  if (/ERR_SSL|EPROTO|handshake|SSL\/TLS|ssl3|wrong version/i.test(both))
    return { reason: 'tls', text: 'TLS el sıkışması reddedildi — sunucu bu bağlantıyı engelliyor ya da adres bayat.' };
  if (/ECONNREFUSED/.test(both)) return { reason: 'refused', text: 'Bağlantı reddedildi (port kapalı).' };
  if (/ECONNRESET/.test(both)) return { reason: 'reset', text: 'Bağlantı sıfırlandı (ağ/ISP engeli olabilir).' };
  if (/abort|timeout|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i.test(both))
    return { reason: 'timeout', text: 'Zaman aşımı — sunucu yanıt vermedi.' };
  return { reason: 'network', text: 'Ağ hatası: ' + (code || msg) };
}

function fetchWith(url, headers, timeoutMs) {
  return safeFetch(url, { headers, timeoutMs });
}

function nextTarget(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const map = lines.find((l) => l.startsWith('#EXT-X-MAP:'));
  if (map) {
    const m = /URI="([^"]+)"/.exec(map);
    if (m) return { kind: 'init', url: new URL(m[1], base).toString() };
  }
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXTINF')) {
      const seg = lines[i + 1];
      if (seg && !seg.startsWith('#')) return { kind: 'segment', url: new URL(seg, base).toString() };
    }
  }
  // Birden fazla varyant varsa en dusuk bit hizlisini (sonuncuyu) sec — daha stabil.
  let variant = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      const v = lines[i + 1];
      if (v && !v.startsWith('#')) variant = new URL(v, base).toString();
    }
  }
  if (variant) return { kind: 'variant', url: variant };
  return null;
}

function looksLikePlaylist(url, contentType) {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('mpegurl')) return true;
  try {
    return /\.m3u8?$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<{ok:boolean, reason:string, text:string, status?:number, kind?:string, at?:string, chain?:string[]}>}
 */
export async function probeStream(rawUrl, { headers = {}, timeoutMs = 25000, follow = true } = {}) {
  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'badurl', text: 'Geçersiz URL.' };
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:')
    return { ok: false, reason: 'badurl', text: 'Sadece http/https desteklenir.' };

  const chain = [];
  let cur = target.toString();
  let triedReferer = false;
  let extra = { ...headers };

  for (let depth = 0; depth < 4; depth++) {
    let res;
    try {
      res = await fetchWith(cur, extra, timeoutMs);
    } catch (e) {
      const c = classifyError(e);
      return { ok: false, reason: c.reason, text: c.text, at: host(cur), chain };
    }

    // 401/403 -> kendi kaynagindan Referer/Origin ile tekrar dene
    if ((res.status === 401 || res.status === 403) && !extra.Referer && !triedReferer) {
      triedReferer = true;
      const o = new URL(cur).origin;
      extra = { ...extra, Referer: o + '/', Origin: o };
      try {
        res = await fetchWith(cur, extra, timeoutMs);
      } catch (e) {
        const c = classifyError(e);
        return { ok: false, reason: c.reason, text: c.text, at: host(cur), chain };
      }
      if (!res.ok) {
        return {
          ok: false,
          reason: 'forbidden',
          status: res.status,
          text: `Kaynak erişimi reddetti (HTTP ${res.status}) — üyelik/token veya Referer gerekiyor olabilir.`,
          at: host(cur),
          chain,
        };
      }
    }

    if (!res.ok) {
      const s = res.status;
      const reason = s === 401 || s === 403 ? 'forbidden' : s === 404 || s === 410 ? 'notfound' : s >= 500 ? 'server' : 'http';
      const text =
        reason === 'forbidden'
          ? `Kaynak erişimi reddetti (HTTP ${s}) — üyelik/token/Referer gerekebilir.`
          : reason === 'notfound'
            ? `Yayın bulunamadı (HTTP ${s}) — adres bayat olabilir.`
            : reason === 'server'
              ? `Kaynak sunucu hatası (HTTP ${s}).`
              : `Beklenmeyen yanıt (HTTP ${s}).`;
      return { ok: false, reason, status: s, text, at: host(cur), chain };
    }

    const ct = res.headers.get('content-type') || '';

    if (!looksLikePlaylist(res.url || cur, ct)) {
      if (ct.includes('video') || ct.includes('octet-stream') || ct.includes('mp2t')) {
        return { ok: true, reason: 'ok', text: 'Yayın erişilebilir (medya akışı).', status: res.status, kind: 'media', at: host(cur), chain };
      }
      return { ok: false, reason: 'notplaylist', text: `İçerik HLS değil (content-type: ${ct || '?'}).`, status: res.status, at: host(cur), chain };
    }

    const text = await res.text();
    if (!text.includes('#EXTM3U')) {
      return { ok: false, reason: 'notplaylist', text: 'Yanıt geçerli bir m3u8 değil (sayfa/HTML döndü).', status: res.status, at: host(cur), chain };
    }

    chain.push(host(cur));
    if (!follow) return { ok: true, reason: 'ok', text: 'Playlist geçerli.', status: res.status, kind: 'playlist', at: host(cur), chain };

    const nxt = nextTarget(text, res.url || cur);
    if (!nxt) return { ok: false, reason: 'empty', text: 'Playlist boş (içinde yayın yok).', at: host(cur), chain };

    if (nxt.kind === 'segment' || nxt.kind === 'init') {
      try {
        const s = await fetchWith(nxt.url, { ...extra, Range: 'bytes=0-1023' }, timeoutMs);
        if (s.ok || s.status === 206)
          return { ok: true, reason: 'ok', text: 'Yayın çalışıyor (segment indirildi).', status: s.status, kind: 'segment', at: host(nxt.url), chain };
        return { ok: false, reason: 'segment', status: s.status, text: `Segment indirilemedi (HTTP ${s.status}).`, at: host(nxt.url), chain };
      } catch (e) {
        const c = classifyError(e);
        return { ok: false, reason: c.reason, text: 'Segment: ' + c.text, at: host(nxt.url), chain };
      }
    }

    cur = nxt.url;
  }

  return { ok: false, reason: 'depth', text: 'Çok fazla katman (playlist döngüsü olabilir).', chain };
}
