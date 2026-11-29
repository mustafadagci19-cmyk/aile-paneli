/* TV - istemci mantigi */
(() => {
  'use strict';

  const els = {
    search: document.getElementById('search'),
    grid: document.getElementById('grid'),
    gridFav: document.getElementById('grid-fav'),
    sectionFav: document.getElementById('section-fav'),
    listTitle: document.getElementById('list-title'),
    empty: document.getElementById('empty'),
    count: document.getElementById('count'),
    player: document.getElementById('player'),
    playerTitle: document.getElementById('player-title'),
    playerMeta: document.getElementById('player-meta'),
    video: document.getElementById('video'),
    videoWrap: document.getElementById('video-wrap'),
    status: document.getElementById('status'),
    diag: document.getElementById('diag'),
    quality: document.getElementById('quality'),
    btnClose: document.getElementById('btn-close'),
    btnFav: document.getElementById('btn-fav'),
    btnFs: document.getElementById('btn-fs'),
    btnDiag: document.getElementById('btn-diag'),
    btnPanel: document.getElementById('btn-panel'),
    panel: document.getElementById('panel'),
    panelClose: document.getElementById('panel-close'),
    addUrl: document.getElementById('add-url'),
    addLogo: document.getElementById('add-logo'),
    addBtn: document.getElementById('add-btn'),
    addMsg: document.getElementById('add-msg'),
    plClear: document.getElementById('pl-clear'),
    btnTestAll: document.getElementById('btn-testall'),
    testMsg: document.getElementById('test-msg'),
    hideBroken: document.getElementById('hide-broken'),
  };

  const FAV_KEY = 'evtv.favs';
  const STATUS_KEY = 'evtv.status';
  const LEGACY_CUSTOM_KEY = 'evtv.custom'; // eski cihaz verisini Firebase'e tasimak icin
  const RENDER_CAP = 1000;

  // Kanal listesi Firebase Realtime Database'de: iki cihaz ayni listeyi gorur.
  const FB_ROOT = 'https://dagci-ailesi-default-rtdb.firebaseio.com/TVKanallari';
  const FB_LIST = FB_ROOT + '.json';
  const fbItem = (id) => FB_ROOT + '/' + encodeURIComponent(id) + '.json';

  const state = {
    base: [],
    channels: [],
    status: {},
    hideBroken: true,
    query: '',
    active: null,
    hls: null,
    youtube: null,
    favs: new Set(),
  };

  /* ------------------------------ yardimcilar ------------------------------ */

  const byId = (id) => state.channels.find((c) => c.id === id);

  function b64url(str) {
    return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function proxyUrl(ch) {
    let u = ch.resolve
      ? '/api/proxy?page=' + encodeURIComponent(ch.resolve)
      : '/api/proxy?url=' + encodeURIComponent(ch.url);
    if (ch.headers && Object.keys(ch.headers).length) u += '&h=' + b64url(JSON.stringify(ch.headers));
    return u;
  }

  function readJSON(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? fallback : v;
    } catch {
      return fallback;
    }
  }

  function saveFavs() {
    // Favoriler SADECE bu cihazda tutulur (Firebase'e gönderilmez).
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify([...state.favs]));
    } catch {
      /* gizli sekme / depolama kapalıysa sessizce geç */
    }
  }
  function saveStatus() {
    localStorage.setItem(STATUS_KEY, JSON.stringify(state.status));
  }

  /* --------------------------- Firebase listesi --------------------------- */

  function channelMap(list) {
    const out = {};
    for (const ch of list) out[ch.id] = ch;
    return out;
  }

  async function fbRead() {
    const r = await fetch(FB_LIST + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('Firebase okunamadi (HTTP ' + r.status + ')');
    const data = await r.json();
    return data ? Object.values(data) : [];
  }

  async function fbWriteAll(list) {
    const r = await fetch(FB_LIST, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(channelMap(list)),
    });
    if (!r.ok) throw new Error('Firebase yazilamadi (HTTP ' + r.status + ')');
  }

  async function fbPut(ch) {
    const r = await fetch(fbItem(ch.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ch),
    });
    if (!r.ok) throw new Error('Firebase yazilamadi (HTTP ' + r.status + ')');
  }

  async function fbDelete(id) {
    const r = await fetch(fbItem(id), { method: 'DELETE' });
    if (!r.ok) throw new Error('Firebase den silinemedi (HTTP ' + r.status + ')');
  }

  // Türkçe A–Z sıralama (Ç/Ğ/İ/Ö/Ş/Ü doğru sırada, sayılar da 1,2,10 şeklinde)
  const collator = new Intl.Collator('tr', { sensitivity: 'base', numeric: true });
  const activeChannels = () => [...state.channels].sort((a, b) => collator.compare(a.name, b.name));

  /** Kanal Firebase listesinden kalici olarak silinir (geri yükleme yok). */
  async function deleteChannel(ch) {
    if (!window.confirm(`"${ch.name}" kanalini silmek istiyor musun?\n\nBu kanal paylasilan listeden kaldirilir ve tum cihazlarda kaybolur.`)) return;
    const onceki = state.channels;
    state.channels = state.channels.filter((c) => c.id !== ch.id);
    if (state.active && state.active.id === ch.id) closePlayer();
    state.favs.delete(ch.id);
    saveFavs();
    delete state.status[ch.id];
    saveStatus();
    render();
    try {
      await fbDelete(ch.id);
    } catch (e) {
      state.channels = onceki;
      render();
      window.alert('Kanal Firebase’den silinemedi: ' + e.message);
    }
  }

  /** Kanalın adını ve logosunu düzenler; Firebase'deki kaydı günceller. */
  async function editChannel(ch) {
    const girilenAd = window.prompt('Kanal adı:', ch.name);
    if (girilenAd === null) return;
    const ad = girilenAd.trim() || ch.name;

    const girilenLogo = window.prompt(
      'Logo adresi (isteğe bağlı):\n' +
      'Doğrudan görsel linki gir (https://.../logo.png).\n' +
      'Boş bırakırsan yazıtabanlı logo kullanılır.',
      ch.logoUrl || ''
    );
    if (girilenLogo === null) return;
    const logoUrl = girilenLogo.trim();

    const guncel = { ...ch, name: ad, logo: ad.slice(0, 4) };
    if (logoUrl) guncel.logoUrl = logoUrl;
    else delete guncel.logoUrl;

    state.channels = state.channels.map((c) => (c.id === ch.id ? guncel : c));
    if (state.active && state.active.id === ch.id) {
      state.active = guncel;
      els.playerTitle.textContent = guncel.name;
    }
    render();
    try {
      await fbPut(guncel);
    } catch (e) {
      state.channels = state.channels.map((c) => (c.id === ch.id ? ch : c));
      render();
      window.alert('Kanal güncellenemedi: ' + e.message);
    }
  }

  function toggleFav(id) {
    if (state.favs.has(id)) state.favs.delete(id);
    else state.favs.add(id);
    saveFavs();
    render();
    if (state.active && state.active.id === id) els.btnFav.classList.toggle('on', state.favs.has(id));
  }

  /* ------------------------------ kart olusturma --------------------------- */

  function card(ch) {
    const btn = document.createElement('div');
    btn.className = 'card';
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    btn.setAttribute('aria-label', ch.name + ' kanalini ac');

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    thumb.style.setProperty('--c', ch.color || '#334155');
    if (ch.logoUrl) {
      const img = document.createElement('img');
      img.className = 'logo-img';
      img.src = ch.logoUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = () => {
        img.remove();
        thumb.textContent = ch.logo || ch.name.slice(0, 3);
      };
      thumb.appendChild(img);
    } else {
      thumb.textContent = ch.logo || ch.name.slice(0, 3);
    }

    const st = state.status[ch.id];
    if (st) {
      const dot = document.createElement('span');
      dot.className = 'dot ' + (st.ok ? 'ok' : 'bad');
      dot.textContent = st.ok ? '✓' : '✕';
      dot.title = st.text || '';
      thumb.appendChild(dot);
    } else if (ch.verified === false) {
      const warn = document.createElement('span');
      warn.className = 'warn';
      warn.textContent = '⚠';
      warn.title = 'Bu kaynak dogrulanmadi';
      thumb.appendChild(warn);
    }

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = ch.name;
    meta.append(name);

    const heart = document.createElement('button');
    heart.className = 'heart' + (state.favs.has(ch.id) ? ' on' : '');
    heart.type = 'button';
    heart.textContent = '♥';
    heart.title = state.favs.has(ch.id) ? 'Favorilerden çıkar' : 'Favorilere ekle';
    heart.setAttribute('aria-label', heart.title);
    heart.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFav(ch.id);
    });

    const edit = document.createElement('button');
    edit.className = 'edit';
    edit.type = 'button';
    edit.textContent = '✎';
    edit.title = ch.name + ' kanalını düzenle (ad / logo)';
    edit.setAttribute('aria-label', edit.title);
    edit.addEventListener('click', (e) => {
      e.stopPropagation();
      editChannel(ch);
    });

    const del = document.createElement('button');
    del.className = 'del';
    del.type = 'button';
    del.textContent = '✕';
    del.title = ch.name + ' kanalini sil';
    del.setAttribute('aria-label', ch.name + ' kanalini sil');
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteChannel(ch);
    });

    btn.append(thumb, meta, heart, edit, del);
    btn.addEventListener('click', () => openChannel(ch.id));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openChannel(ch.id);
      }
    });
    return btn;
  }

  /* --------------------------------- render -------------------------------- */

  function visibleChannels() {
    const q = state.query.toLocaleLowerCase('tr');
    return activeChannels().filter((ch) => {
      if (q && !ch.name.toLocaleLowerCase('tr').includes(q)) return false;
      if (state.hideBroken && state.status[ch.id] && state.status[ch.id].ok === false) return false;
      return true;
    });
  }

  function render() {
    const favs = activeChannels().filter((c) => state.favs.has(c.id));
    els.sectionFav.hidden = favs.length === 0;
    els.gridFav.replaceChildren(...favs.map(card));

    let list = visibleChannels();
    const capped = list.length > RENDER_CAP;
    if (capped) list = list.slice(0, RENDER_CAP);
    els.grid.replaceChildren(...list.map(card));
    els.empty.hidden = list.length > 0;
    els.listTitle.textContent = state.query ? `Kanallar (${list.length})` : 'Kanallar';
    if (capped) els.listTitle.textContent += ` — ilk ${RENDER_CAP} gösteriliyor, aramayı kullan`;

    const activeIds = new Set(activeChannels().map((c) => c.id));
    const tested = Object.keys(state.status).filter((k) => activeIds.has(k)).length;
    els.count.textContent = `${visibleChannels().length} kanal • ${state.favs.size} favori${tested ? ` • ${tested} test edildi` : ''}`;
  }

  /* -------------------------------- oynatici ------------------------------- */

  function setStatus(text, isError) {
    if (!text) {
      els.status.hidden = true;
      return;
    }
    els.status.hidden = false;
    els.status.textContent = text;
    els.status.classList.toggle('error', !!isError);
  }

  function showDiag(text, isError) {
    if (!text) {
      els.diag.hidden = true;
      return;
    }
    els.diag.hidden = false;
    els.diag.textContent = text;
    els.diag.classList.toggle('error', !!isError);
  }

  function destroyPlayer() {
    if (state.hls) {
      try {
        state.hls.destroy();
      } catch {
        /* yoksay */
      }
      state.hls = null;
    }
    if (state.youtube) {
      state.youtube.remove();
      state.youtube = null;
    }
    els.video.hidden = false;
    els.quality.hidden = false;
  }

  function fillQuality(levels, current) {
    els.quality.replaceChildren();
    const auto = document.createElement('option');
    auto.value = '-1';
    auto.textContent = 'Otomatik';
    els.quality.appendChild(auto);
    (levels || []).forEach((lv, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = lv.height ? `${lv.height}p` : `${Math.round((lv.bitrate || 0) / 1000)}k`;
      els.quality.appendChild(o);
    });
    els.quality.value = String(current ?? -1);
  }

  const MAX_PLAY_RETRIES = 3;
  let playGen = 0; // bekleyen yeniden denemeleri iptal etmek icin

  function headerSuffix(ch) {
    return ch.headers && Object.keys(ch.headers).length
      ? '&h=' + b64url(JSON.stringify(ch.headers))
      : '';
  }

  /** Yeniden denemede kullanilacak taze kaynagi bulur. */
  async function freshSource(ch) {
    // Token'li sayfalarda (orn. NOW) her denemede yeni adres cikar.
    if (ch.resolve) {
      try {
        const r = await fetch('/api/resolve?page=' + encodeURIComponent(ch.resolve));
        const d = await r.json();
        if (d.ok && d.url) return '/api/proxy?url=' + encodeURIComponent(d.url) + headerSuffix(ch);
      } catch {
        /* proxy yine de sayfayi cozecek */
      }
      return proxyUrl(ch);
    }
    // Yedek adres listesi varsa siradakine gec.
    if (Array.isArray(ch.urls) && ch.urls.length > 1) {
      ch._urlIdx = ((ch._urlIdx || 0) + 1) % ch.urls.length;
      return '/api/proxy?url=' + encodeURIComponent(ch.urls[ch._urlIdx]) + headerSuffix(ch);
    }
    // Ayni adresi cache-bust ile tekrar dene.
    return proxyUrl(ch) + '&r=' + Date.now().toString(36);
  }

  function markFailed(ch, text) {
    state.status[ch.id] = { ok: false, reason: 'playback', text };
    saveStatus();
    render();
  }

  function play(ch) {
    playGen++;
    startPlay(ch, proxyUrl(ch), 0, playGen);
  }

  function startPlay(ch, src, attempt, gen) {
    const video = els.video;
    if (gen !== playGen || state.active !== ch) return; // eski deneme, iptal et

    destroyPlayer();
    showDiag('');
    video.removeAttribute('src');
    video.load();
    fillQuality([], -1);

    // Resmi YouTube canli yayini (orn. Haber Global, TV100)
    if (ch.youtube) {
      els.quality.hidden = true;
      video.hidden = true;
      setStatus('');
      const frame = document.createElement('iframe');
      frame.className = 'yt-frame';
      frame.src =
        'https://www.youtube.com/embed/' + encodeURIComponent(ch.youtube) +
        '?autoplay=1&rel=0&modestbranding=1&playsinline=1';
      frame.title = ch.name + ' - resmi YouTube canli yayini';
      frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.allowFullscreen = true;
      els.videoWrap.appendChild(frame);
      state.youtube = frame;
      return;
    }

    setStatus(attempt > 0 ? `Bağlanıyor… (deneme ${attempt + 1})` : 'Yükleniyor…');
    video.onplaying = () => setStatus('');

    let retried = false;
    const retry = (msg) => {
      if (retried || gen !== playGen || state.active !== ch) return;
      retried = true;
      if (attempt < MAX_PLAY_RETRIES) {
        showDiag(msg + `\nYeniden deneniyor… (${attempt + 1}/${MAX_PLAY_RETRIES})`);
        setStatus('Yayına bağlanılamadı. Yeniden deneniyor…', true);
        freshSource(ch).then((next) => {
          if (gen !== playGen || state.active !== ch) return;
          startPlay(ch, next, attempt + 1, gen);
        });
      } else {
        setStatus('Bu yayın açılamadı.', true);
        showDiag(msg, true);
        markFailed(ch, msg);
      }
    };

    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
        // Yavas/aralikli CDN'lere karsi daha toleransli yukleme
        manifestLoadingMaxRetry: 4,
        manifestLoadingRetryDelay: 1000,
        levelLoadingMaxRetry: 4,
        levelLoadingRetryDelay: 1000,
        levelLoadingMaxRetryTimeout: 10000,
        fragLoadingMaxRetry: 4,
        fragLoadingRetryDelay: 1000,
        fragLoadingMaxRetryTimeout: 10000,
      });
      state.hls = hls;

      hls.on(window.Hls.Events.MANIFEST_PARSED, (_e, data) => {
        fillQuality(data.levels, hls.autoLevelEnabled ? -1 : hls.currentLevel);
        showDiag('');
        video.play().catch(() => setStatus('Oynatmak icin ▶ tusuna basin'));
      });

      hls.on(window.Hls.Events.LEVEL_SWITCHED, (_e, data) => {
        els.quality.value = hls.autoLevelEnabled ? '-1' : String(data.level);
      });

      hls.on(window.Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        const detail = data.details || data.type || 'bilinmeyen hata';
        // Taze HLS ornegi ve (varsa) yeni adresle yeniden dene — en guvenli kurtarma.
        retry(detail);
      });

      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      video.addEventListener('error', () => retry('Yayın açılamadı (tarayıcı oynatıcısı).'), { once: true });
      video.play().catch(() => {});
    } else {
      setStatus('Tarayıcı HLS oynatmayı desteklemiyor.', true);
    }
  }

  function openChannel(id) {
    const ch = byId(id);
    if (!ch) return;
    state.active = ch;
    els.player.hidden = false;
    document.body.classList.add('no-scroll');
    els.playerTitle.textContent = ch.name;
    els.playerMeta.textContent = ch.url || ch.resolve || (ch.youtube ? 'YouTube: ' + ch.youtube : '');
    els.btnFav.classList.toggle('on', state.favs.has(ch.id));
    history.replaceState(null, '', '#kanal=' + encodeURIComponent(ch.id));
    play(ch);
  }

  function closePlayer() {
    playGen++;
    els.player.hidden = true;
    document.body.classList.remove('no-scroll');
    destroyPlayer();
    els.video.removeAttribute('src');
    els.video.load();
    showDiag('');
    state.active = null;
    history.replaceState(null, '', location.pathname + location.search);
  }

  async function diagnose() {
    const ch = state.active;
    if (!ch) return;
    showDiag('Test ediliyor…');
    try {
      if (ch.youtube) {
        state.status[ch.id] = {
          ok: true,
          reason: 'youtube',
          text: 'Resmi YouTube canli yayini (gomulu oynatici).',
        };
        saveStatus();
        showDiag('✅ Resmi YouTube canli yayini.\nAdres: https://www.youtube.com/watch?v=' + ch.youtube);
        render();
        return;
      }
      let u = ch.resolve
        ? '/api/probe?page=' + encodeURIComponent(ch.resolve)
        : '/api/probe?url=' + encodeURIComponent(ch.url);
      if (ch.headers && Object.keys(ch.headers).length) u += '&h=' + b64url(JSON.stringify(ch.headers));
      const r = await fetch(u);
      const d = await r.json();
      state.status[ch.id] = d;
      saveStatus();
      const lines = [(d.ok ? '✅ ' : '❌ ') + (d.text || '')];
      if (d.chain && d.chain.length) lines.push('Zincir: ' + d.chain.join(' → '));
      lines.push('Adres: ' + (ch.url || ch.resolve));
      showDiag(lines.join('\n'), !d.ok);
      render();
    } catch (e) {
      showDiag('Test başarısız: ' + e.message, true);
    }
  }

  /* --------------------------------- panel --------------------------------- */

  function setMsg(el, text, isError) {
    el.textContent = text || '';
    el.classList.toggle('error', !!isError);
  }

  function openPanel() {
    els.panel.hidden = false;
    document.body.classList.add('no-scroll');
  }
  function closePanel() {
    els.panel.hidden = true;
    document.body.classList.remove('no-scroll');
  }

  /** Adres otomatik kanal adi uretir; ayri bir ad alani gerekmez. */
  function nameFromUrl(url) {
    try {
      const u = new URL(url);
      const raw = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '')
        .replace(/\.m3u8?$/i, '')
        .trim();
      const generic = /^(master|index|playlist|live|hls|stream|variant|video)$/i.test(raw);
      const name = raw && !generic
        ? raw.replace(/[-_]+/g, ' ')
        : u.hostname.replace(/^www\./, '').split('.')[0].replace(/[-_]+/g, ' ');
      return (name || 'Yeni Kanal').toLocaleUpperCase('tr');
    } catch {
      return 'Yeni Kanal';
    }
  }

  function mergeChannels(list) {
    const merged = new Map(state.channels.map((c) => [c.id, c]));
    for (const c of list) merged.set(c.id, c);
    return [...merged.values()];
  }

  /** Tek kanal ekler; yayın doğrulanır, sonra kullanıcıya kanal adı sorulur. */
  async function addSingle(url, givenName) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Adres http/https ile başlamalı.');
    const pr = await fetch('/api/probe?url=' + encodeURIComponent(url));
    const result = await pr.json();
    if (!result.ok) throw new Error('Yayın çalışmıyor: ' + (result.text || 'bilinmeyen hata'));

    const otomatikAd = givenName || nameFromUrl(url);
    const girilenAd = window.prompt('Kanal adı:', otomatikAd);
    if (girilenAd === null) return null; // kullanıcı iptal etti
    const name = girilenAd.trim() || otomatikAd;

    const ch = {
      id: 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      name,
      logo: name.slice(0, 4),
      color: '#2563eb',
      verified: true,
      url,
    };
    const logoUrl = (els.addLogo?.value || '').trim();
    if (logoUrl) ch.logoUrl = logoUrl;
    await fbPut(ch);
    state.channels.push(ch);
    state.status[ch.id] = result;
    saveStatus();
    render();
    return name;
  }

  async function importList(body) {
    const res = await fetch('/api/playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.channels?.length) throw new Error(data.error || 'Listede kanal bulunamadı.');
    const next = mergeChannels(data.channels);
    await fbWriteAll(next);
    state.channels = next;
    render();
    return data.channels.length;
  }

  /** Tek alan: .m3u8 = tek yayın, .m3u / EXTINF = liste, diğer adresler önce liste denenir. */
  async function addChannels() {
    const raw = els.addUrl.value.trim();
    if (!raw) return setMsg(els.addMsg, 'Bir adres yapıştır.', true);
    setMsg(els.addMsg, 'Ekleniyor…');
    els.addBtn.disabled = true;
    try {
      const inline = raw.includes('#EXTM3U') || raw.includes('#EXTINF') || raw.includes('\n');

      if (inline) {
        const content = raw.includes('#EXTM3U') ? raw : '#EXTM3U\n' + raw;
        try {
          const n = await importList({ content });
          els.addUrl.value = '';
          return setMsg(els.addMsg, `✅ ${n} kanal eklendi.`);
        } catch (listError) {
          // Satır içinde tek yayın verilmişse liste ayrıştırması boş dönebilir.
          const url = (raw.match(/https?:\/\/[^\s]+/i) || [])[0];
          if (!url || (raw.match(/https?:\/\//gi) || []).length > 1) throw listError;
          const ext = /(?:^|\n)#EXTINF:[^\n]*,([^\n]+)/i.exec(raw);
          const name = await addSingle(url.replace(/[),.;]+$/, ''), ext ? ext[1].trim() : undefined);
          if (name === null) return setMsg(els.addMsg, 'İptal edildi.');
          els.addUrl.value = '';
          return setMsg(els.addMsg, `✅ "${name}" eklendi.`);
        }
      }

      if (!/^https?:\/\//i.test(raw)) return setMsg(els.addMsg, 'Adres http/https ile başlamalı.', true);

      if (/\.m3u8(?:\?|#|$)/i.test(raw)) {
        const name = await addSingle(raw);
        if (name === null) return setMsg(els.addMsg, 'İptal edildi.');
        els.addUrl.value = '';
        return setMsg(els.addMsg, `✅ "${name}" eklendi.`);
      }

      // Uzantı yoksa önce liste dene; liste değilse tek yayın olarak dene.
      setMsg(els.addMsg, 'Liste olarak deneniyor…');
      try {
        const n = await importList({ url: raw });
        localStorage.setItem('evtv.listUrl', raw);
        els.addUrl.value = '';
        return setMsg(els.addMsg, `✅ ${n} kanal eklendi.`);
      } catch (listError) {
        setMsg(els.addMsg, 'Tek yayın olarak deneniyor…');
        const name = await addSingle(raw);
        if (name === null) return setMsg(els.addMsg, 'İptal edildi.');
        els.addUrl.value = '';
        return setMsg(els.addMsg, `✅ "${name}" eklendi.`);
      }
    } catch (e) {
      setMsg(els.addMsg, 'Eklenemedi: ' + e.message, true);
    } finally {
      els.addBtn.disabled = false;
    }
  }

  async function clearPlaylist() {
    if (!window.confirm('Liste varsayılan 38 kanala sıfırlanacak. Eklediğin kanallar Firebase’den silinecek. Devam et?')) return;
    try {
      await fbWriteAll(state.base);
      state.channels = [...state.base];
      localStorage.removeItem('evtv.listUrl');
      render();
      els.addUrl.value = '';
      setMsg(els.addMsg, '✅ Liste varsayılan kanallara döndü.');
    } catch (e) {
      setMsg(els.addMsg, e.message, true);
    }
  }

  async function testAll() {
    setMsg(els.testMsg, `${activeChannels().length} kanal test ediliyor…`);
    els.btnTestAll.disabled = true;
    try {
      const channels = activeChannels();
      const youtubeChannels = channels.filter((c) => c.youtube);
      const items = channels
        .filter((c) => !c.youtube)
        .map((c) => ({ id: c.id, url: c.url, resolve: c.resolve, headers: c.headers }));
      const res = await fetch('/api/probe-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const { results } = await res.json();
      for (const c of youtubeChannels) {
        results.push({ id: c.id, ok: true, reason: 'youtube', text: 'Resmi YouTube canli yayini.' });
      }
      let ok = 0;
      for (const r of results) {
        state.status[r.id] = r;
        if (r.ok) ok++;
      }
      saveStatus();
      render();
      const bad = results.filter((r) => !r.ok);
      const reasons = {};
      for (const b of bad) reasons[b.reason] = (reasons[b.reason] || 0) + 1;
      const summary = Object.entries(reasons)
        .map(([k, v]) => `${v} ${reasonLabel(k)}`)
        .join(', ');
      setMsg(els.testMsg, `${ok}/${results.length} çalışıyor.${summary ? ' Sorunlar: ' + summary : ''}`);
    } catch (e) {
      setMsg(els.testMsg, 'Test başarısız: ' + e.message, true);
    } finally {
      els.btnTestAll.disabled = false;
    }
  }

  function reasonLabel(r) {
    return (
      {
        dns: 'DNS',
        tls: 'TLS engeli',
        forbidden: 'erişim reddi (403)',
        notfound: 'bulunamadı (404)',
        timeout: 'zaman aşımı',
        reset: 'bağlantı sıfırlandı',
        server: 'sunucu hatası',
        notplaylist: 'HLS değil',
        segment: 'segment hatası',
        empty: 'boş liste',
        youtube: 'YouTube',
      }[r] || r
    );
  }

  /* --------------------------------- olaylar ------------------------------- */

  els.search.addEventListener('input', () => {
    state.query = els.search.value.trim();
    render();
  });

  els.btnClose.addEventListener('click', closePlayer);
  els.btnDiag.addEventListener('click', diagnose);
  els.btnFav.addEventListener('click', () => state.active && toggleFav(state.active.id));

  els.btnFs.addEventListener('click', () => {
    const el = els.videoWrap;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (els.video.webkitEnterFullscreen) els.video.webkitEnterFullscreen();
  });

  els.quality.addEventListener('change', () => {
    if (state.hls) state.hls.currentLevel = Number(els.quality.value);
  });

  els.btnPanel.addEventListener('click', openPanel);
  els.panelClose.addEventListener('click', closePanel);
  els.panel.addEventListener('click', (e) => {
    if (e.target === els.panel) closePanel();
  });
  els.addBtn.addEventListener('click', addChannels);
  els.plClear.addEventListener('click', clearPlaylist);
  els.btnTestAll.addEventListener('click', testAll);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.panel.hidden) closePanel();
    else if (!els.player.hidden) closePlayer();
  });

  window.addEventListener('hashchange', () => {
    const m = /(?:^|[#&])kanal=([^&]+)/.exec(location.hash);
    if (m) openChannel(decodeURIComponent(m[1]));
    else if (!els.player.hidden) closePlayer();
  });

  /* --------------------------------- baslat -------------------------------- */

  async function init() {
    state.favs = new Set(readJSON(FAV_KEY, []));
    state.status = readJSON(STATUS_KEY, {});
    state.hideBroken = localStorage.getItem('evtv.hideBroken') !== '0';
    els.hideBroken.checked = state.hideBroken;
    els.hideBroken.addEventListener('change', () => {
      state.hideBroken = els.hideBroken.checked;
      localStorage.setItem('evtv.hideBroken', state.hideBroken ? '1' : '0');
      render();
    });

    try {
      const res = await fetch('/data/channels.json', { cache: 'no-cache' });
      const data = await res.json();
      state.base = data.channels || [];
    } catch {
      els.grid.innerHTML = '<p class="empty">Kanal listesi yüklenemedi.</p>';
      return;
    }
    // Listeyi Firebase'den oku; hic yokse varsayilanlari (ve eski cihaz verisini) yukle.
    try {
      const fbChannels = await fbRead();
      if (fbChannels.length) {
        state.channels = fbChannels;
      } else {
        state.channels = [...state.base, ...readJSON(LEGACY_CUSTOM_KEY, [])];
        await fbWriteAll(state.channels);
      }
    } catch (e) {
      state.channels = [...state.base];
      setMsg(els.addMsg, 'Firebase’e bağlanılamadı, varsayılan liste gösteriliyor: ' + e.message, true);
    }
    // Silinmiş kanalların eski favori kayıtlarını cihazdan temizle.
    const gecerli = new Set(state.channels.map((c) => c.id));
    const temizFavs = new Set([...state.favs].filter((id) => gecerli.has(id)));
    if (temizFavs.size !== state.favs.size) {
      state.favs = temizFavs;
      saveFavs();
    }
    render();

    const m = /(?:^|[#&])kanal=([^&]+)/.exec(location.hash);
    if (m) openChannel(decodeURIComponent(m[1]));
  }

  init();
})();
