// M3U / M3U8 playlist ayristirici
// Desteklenen: #EXTINF (tvg-logo, group-title, tvg-id, tvg-name), #EXTGRP

export function parseM3U(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let pending = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const attrPart = line.slice(8);
      const attrs = {};
      const re = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
      let m;
      while ((m = re.exec(attrPart))) attrs[m[1].toLowerCase()] = m[2];

      // Tirnakli alanlari cikarip isim kismini al (ilk virgulden sonrasi)
      const cleaned = attrPart.replace(/[a-zA-Z0-9_-]+="[^"]*"/g, '');
      const idx = cleaned.indexOf(',');
      const name = (idx >= 0 ? cleaned.slice(idx + 1) : '').trim();

      pending = {
        name: name || attrs['tvg-name'] || 'Kanal',
        logo: attrs['tvg-logo'] || '',
        group: attrs['group-title'] || '',
        tvgId: attrs['tvg-id'] || '',
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:') && pending) {
      pending.group = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#')) continue;

    if (pending) {
      out.push({ ...pending, url: line });
      pending = null;
    }
  }

  return out;
}

/** M3U girdisini uygulamanin kanal formatina cevirir. */
export function toChannels(entries) {
  const palette = ['#3b82f6', '#0ea5e9', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#ef4444', '#6366f1', '#14b8a6', '#a855f7'];
  return entries.map((e, i) => ({
    id: 'custom-' + hash([e.name, e.url, i].join('|')),
    name: e.name,
    category: e.group || 'Listem',
    logo: initials(e.name),
    color: palette[hash(e.name) % palette.length],
    url: e.url,
    logoUrl: e.logo || undefined,
    custom: true,
  }));
}

function initials(name) {
  const clean = String(name).replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (!words.length) return 'TV';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return (words[0][0] + words[1][0] + (words[2] ? words[2][0] : '')).toUpperCase();
}

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h;
}
