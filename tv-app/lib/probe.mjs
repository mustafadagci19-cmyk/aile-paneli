// Yayin saglik kontrolu: master -> variant -> segment zincirini gercekten indirir.

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const host = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '?';
  }
};

export function classifyError(err) {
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

async function fetchWith(url, headers, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { 'User-Agent': DEFAULT_UA, Accept: '*/*', ...headers },
      signal: ctrl.signal,
      redirect: 'follow',
    });
  } finally {
    clearTimeout(t);
  }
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
