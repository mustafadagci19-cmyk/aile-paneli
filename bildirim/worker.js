/**
 * Aile Paneli — Telefon Bildirim Servisi
 * Cloudflare Worker (ücretsiz plan yeterli)
 *
 * Cron: her dakikada bir çalışır (site kapalıyken de). Dakika hassasiyeti için.
 *
 * BİLDİRİM KURALLARI (hepsi TR saatiyle, saatler Ayarlar'dan okunur):
 *   09:00 → Hava durumu: ana sayfada kalpli şehir için bugünün özeti (günde 1 kez)
 *   10:00 → İlaç: SKT'ye 1 hafta (7 gün) kalınca 1 bildirim (ilaç başına 1 kez)
 *   10:00 → Etkinlik: etkinlikte seçilen hatırlatmalar (1 hafta / 3 gün / 1 gün önce)
 *                      + etkinlik günü HER ZAMAN. Her etkinlik ayrı bildirim üretir.
 *
 *   - Saatler "HH:MM" olarak Firebase /Ayarlar (genel) veya
 *     /Ayarlar/Profiller/{mustafa|simay} (kişiye özel) altından okunur.
 *   - Ayarlar yoksa env değerleri (HAVA_SAAT / BILDIRIM_SAAT) kullanılır.
 *   - 00:00–09:00 arası HİÇBİR ŞEY gönderilmez. (MiniÇiz anlık gönderimleri hariç)
 *   - Aynı bildirim bir daha gönderilmez (/BildirimGecmisi; kişi + saat anahtarlı).
 *   - 1 bekleyen → tek bildirim, birden fazla → tek özet (kapatılabilir).
 *   - /PushAbonelikleri altındaki cihazlara profiline göre Web Push gönderir.
 *
 * MiniÇiz: tarayıcı çizimi /MiniCiz yoluna yazar, sonra /miniciz endpoint'ini
 * çağırır. Worker gönderen cihazı hariç tutar, karşı cihaza anlık push atar.
 * Çizimin kendisi push mesajında değil Firebase'de durur; bildirime dokununca
 * MiniÇiz /MiniCiz kaydını okuyup çizimi gösterir.
 *
 * Gerekli ayarlar (Settings > Variables and Secrets):
 *   VAPID_JWK      -> gizli anahtar (JSON). ZORUNLU.
 *   TEST_TOKEN     -> /test, /durum, /bekleyen, /calistir için basit şifre. Önerilir.
 *   FIREBASE_URL   -> varsayılan: https://dagci-ailesi-default-rtdb.firebaseio.com
 *   VAPID_SUBJECT  -> varsayılan: mailto:aile-paneli@ornek.com
 *   SESSIZ_BITIS   -> varsayılan: 9   (sabah 09:00'a kadar sessiz)
 *   HAVA_SAAT      -> yedek: 9   (Ayarlar yoksa hava saati)
 *   BILDIRIM_SAAT  -> yedek: 10  (Ayarlar yoksa ilaç + etkinlik saati)
 *   HAVA_API       -> varsayılan: Open-Meteo adresi (test için değiştirilebilir)
 *
 * SİNEMA KUTUSU (tarayıcıdan token görmeden TMDB/OMDb kullanmak için):
 *   TMDB_TOKEN     -> TMDB v4 Bearer token veya v3 API key. ZORUNLU (akıllı ekleme için).
 *   OMDB_KEY       -> OMDb ücretsiz API key. IMDb puanı için önerilir.
 *
 *   GET /api/tmdb/ara?q=...&tip=film|dizi   -> arama sonuçları
 *   GET /api/tmdb/detay?tip=...&id=...      -> afiş/özet/süre/tür/fragman/platform/sezonlar + IMDb puanı
 *   GET /api/omdb?imdb=tt...                -> sadece IMDb puanı
 *   Bu üç yol TEST_TOKEN gerektirmez (tarayıcı doğrudan çağırır).
 */

const VARSAYILAN = {
  FIREBASE_URL: 'https://dagci-ailesi-default-rtdb.firebaseio.com',
  VAPID_SUBJECT: 'mailto:aile-paneli@ornek.com',
  SESSIZ_BITIS: 9, // TR saatiyle bu saatten önce bildirim gitmez
  HAVA_SAAT: 9, // hava durumu bildirimi
  BILDIRIM_SAAT: 10, // ilaç + etkinlik bildirimi
  HAVA_API: 'https://api.open-meteo.com/v1/forecast',
};

const ILAC_ESIK_GUN = 7; // SKT'ye 1 hafta kalınca
const TR_OFFSET_MS = 3 * 60 * 60 * 1000; // Türkiye UTC+3 (yaz saati yok)
const GUN_MS = 86400000;

// ---------------------------------------------------------------------------
// Küçük yardımcılar
// ---------------------------------------------------------------------------
const kodlayici = new TextEncoder();

const CORS_BASLIKLARI = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type',
};

const json = (veri, durum = 200) =>
  new Response(JSON.stringify(veri, null, 2), {
    status: durum,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_BASLIKLARI },
  });

function b64url(veri) {
  const bayt = veri instanceof Uint8Array ? veri : new Uint8Array(veri);
  let s = '';
  for (const b of bayt) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlCoz(metin) {
  const s = metin.replace(/-/g, '+').replace(/_/g, '/');
  const ham = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const bayt = new Uint8Array(ham.length);
  for (let i = 0; i < ham.length; i++) bayt[i] = ham.charCodeAt(i);
  return bayt;
}

function b64urlMetin(metin) {
  return b64url(kodlayici.encode(metin));
}

function birlestir(...parcalar) {
  const toplam = parcalar.reduce((n, p) => n + p.length, 0);
  const cikti = new Uint8Array(toplam);
  let konum = 0;
  for (const p of parcalar) {
    cikti.set(p, konum);
    konum += p.length;
  }
  return cikti;
}

// ---------------------------------------------------------------------------
// Zaman (TR = UTC+3, sabit)
// ---------------------------------------------------------------------------
function trSaati(saatZorla, dakikaZorla) {
  const d = new Date(Date.now() + TR_OFFSET_MS);
  const saat = Number.isInteger(saatZorla) ? saatZorla : d.getUTCHours();
  const dakika = Number.isInteger(dakikaZorla) ? dakikaZorla : d.getUTCMinutes();
  return {
    saat,
    dakika,
    metin: `${String(saat).padStart(2, '0')}:${String(dakika).padStart(2, '0')}`,
    tarih: `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`,
  };
}

/** "09:00" / 9 / undefined -> { saat, dakika } */
function saatDakika(metin, varsayilan) {
  const coz = (v) => {
    if (typeof v === 'number' && Number.isInteger(v)) return { saat: v, dakika: 0 };
    const m = String(v == null ? '' : v).trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const s = Number(m[1]);
    const d = Number(m[2]);
    if (s < 0 || s > 23 || d < 0 || d > 59) return null;
    return { saat: s, dakika: d };
  };
  return coz(metin) || coz(varsayilan) || { saat: 9, dakika: 0 };
}

const saatMetin = (sd) => `${String(sd.saat).padStart(2, '0')}:${String(sd.dakika).padStart(2, '0')}`;
const dakikaDilimi = (sd) => sd.saat * 60 + sd.dakika;

/** Hedef dakikadan sonraki 1 saatlik pencerede miyiz? (cron gecikmesine tolerans) */
function siradaMi(hedef, simdi) {
  const h = dakikaDilimi(hedef);
  const a = dakikaDilimi(simdi);
  return a >= h && a < h + 60;
}

/** Hedef dakikadan sonraki `pencere` dakikalık dar aralıkta mıyız? (namaz için) */
function siradaMiPencere(hedef, simdi, pencere = 10) {
  const h = dakikaDilimi(hedef);
  const a = dakikaDilimi(simdi);
  return a >= h && a < h + pencere;
}

// ---------------------------------------------------------------------------
// Namaz vakitleri (Diyanet / ezanvakti.emushaf.net)
// ---------------------------------------------------------------------------
const NAMAZ_VAKITLERI = [
  { anahtar: 'imsak',  alan: 'Imsak',  ad: 'İmsak',  emoji: '🌙' },
  { anahtar: 'gunes',  alan: 'Gunes',  ad: 'Güneş',  emoji: '🌅' },
  { anahtar: 'ogle',   alan: 'Ogle',   ad: 'Öğle',   emoji: '☀️' },
  { anahtar: 'ikindi', alan: 'Ikindi', ad: 'İkindi', emoji: '🌤️' },
  { anahtar: 'aksam',  alan: 'Aksam',  ad: 'Akşam',  emoji: '🌇' },
  { anahtar: 'yatsi',  alan: 'Yatsi',  ad: 'Yatsı',  emoji: '🌌' },
];
const NAMAZ_VARSAYILAN_SECIM = ['imsak', 'ogle', 'ikindi', 'aksam', 'yatsi'];
const NAMAZ_VARSAYILAN_ILCE = '9541';
const NAMAZ_VARSAYILAN_KONUM = 'İstanbul / Bahçelievler';

/** "7.12.2026" / "07.12.2026" -> aynı gün mü? */
function tarihKisaEsit(a, b) {
  const coz = (v) => {
    const m = String(v == null ? '' : v).trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    return m ? { g: Number(m[1]), a: Number(m[2]), y: Number(m[3]) } : null;
  };
  const x = coz(a);
  const y = coz(b);
  return !!x && !!y && x.g === y.g && x.a === y.a && x.y === y.y;
}

function profilAdi(deger) {
  const p = String(deger || '').toLowerCase();
  return p === 'simay' || p === 'esim' ? 'simay' : 'mustafa';
}

/** TR'de bugünün 00:00'ı (ms) */
function bugunMs() {
  const d = new Date(Date.now() + TR_OFFSET_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** ms -> "YYYY-MM-DD" */
function isoGun(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** "20 Kasım Cuma" */
function uzunTarih(ms) {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${AYLAR[d.getUTCMonth()]} ${GUNLER[d.getUTCDay()]}`;
}

/** "DD.MM.YYYY" veya "MM.YYYY" -> o günün 00:00'ı (ms). Hatalıysa null. */
function sktMs(skt) {
  const parcalar = String(skt).trim().split('.');
  if (parcalar.length === 2) {
    const ay = parseInt(parcalar[0], 10) - 1;
    const yil = parseInt(parcalar[1], 10);
    if (!yil || ay < 0 || ay > 11) return null;
    const sonGun = new Date(Date.UTC(yil, ay + 1, 0)).getUTCDate();
    return Date.UTC(yil, ay, sonGun);
  }
  if (parcalar.length === 3) {
    const gun = parseInt(parcalar[0], 10);
    const ay = parseInt(parcalar[1], 10) - 1;
    const yil = parseInt(parcalar[2], 10);
    if (!yil || ay < 0 || ay > 11 || !gun) return null;
    return Date.UTC(yil, ay, gun);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Etkinlik tarih matematiği (ana sayfa / etkinlikler.html ile aynı)
// ---------------------------------------------------------------------------
/**
 * Mutlak ay indeksinden tarih üret. Gün o ayda yoksa ayın son günü
 * (31 Ocak + 1 ay = 28 Şubat). Tek istisna: 29 Şubat → 1 Mart.
 */
function ayGunTarihi(mutlakAy, gun) {
  const y = Math.floor(mutlakAy / 12);
  const m = mutlakAy - y * 12;
  const ayGun = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  if (gun <= ayGun) return Date.UTC(y, m, gun);
  if (gun === 29 && m === 1) return Date.UTC(y, m, ayGun + 1);
  return Date.UTC(y, m, ayGun);
}

/** Kayıttaki yineleme bilgisi (eski kayıtlarda sadece yilTekrar var) */
function tekrarBilgisi(etk) {
  if (!etk) return null;
  const t = etk.tekrar;
  if (t && t.birim) {
    const birim = String(t.birim);
    if (!['gun', 'hafta', 'ay', 'yil'].includes(birim)) return null;
    const deger = Math.max(1, Math.min(120, Number(t.deger) || 1));
    return { birim, deger };
  }
  if (etk.yilTekrar === true) return { birim: 'yil', deger: 1 };
  return null;
}

/** Etkinliğin bugünden itibaren bir sonraki gerçekleşme tarihi (ms) */
function sonrakiTarih(etk, bugun) {
  if (!etk || !etk.tarih) return null;
  const [y, m, g] = String(etk.tarih).split('-').map(Number);
  if (!y || !m || !g) return null;

  const taban = Date.UTC(y, m - 1, g); // 29 Şubat → 1 Mart (JS normalizes)
  const tek = tekrarBilgisi(etk);
  if (!tek) return taban;
  if (taban >= bugun) return taban;

  if (tek.birim === 'gun' || tek.birim === 'hafta') {
    const adim = (tek.birim === 'gun' ? tek.deger : tek.deger * 7) * GUN_MS;
    return taban + Math.ceil((bugun - taban) / adim) * adim;
  }

  const ilkAy = y * 12 + (m - 1);
  const adimAy = tek.birim === 'ay' ? tek.deger : tek.deger * 12;
  const bugunT = new Date(bugun);
  const hedefAy = bugunT.getUTCFullYear() * 12 + bugunT.getUTCMonth();
  let n = Math.max(0, Math.floor((hedefAy - ilkAy) / adimAy) - 1);

  let sonuc = ayGunTarihi(ilkAy + n * adimAy, g);
  let guvenlik = 0;
  while (sonuc < bugun && guvenlik < 2000) {
    n++;
    sonuc = ayGunTarihi(ilkAy + n * adimAy, g);
    guvenlik++;
  }
  return sonuc;
}

/** Kayıttaki geçerlilik (bitiş) tarihi — yoksa null */
function bitisTarihi(etk) {
  if (!etk || !etk.bitisTarihi) return null;
  const [y, m, g] = String(etk.bitisTarihi).split('-').map(Number);
  if (!y || !m || !g) return null;
  return Date.UTC(y, m - 1, g);
}

// ---------------------------------------------------------------------------
// Firebase
// ---------------------------------------------------------------------------
const fbKok = (env) => String(env.FIREBASE_URL || VARSAYILAN.FIREBASE_URL).replace(/\/+$/, '');

// Aile hesabiyla Firebase ID token al. Token isolate icinde onbellege alinir.
let fbTokenOnbellek = { anahtar: '', token: '', bitis: 0 };

async function fbToken(env) {
  const apiKey = env.FB_API_KEY;
  const eposta = env.FB_EPOSTA;
  const sifre = env.FB_SIFRE;

  if (!apiKey || !eposta || !sifre) {
    throw new Error('Firebase kimlik bilgileri eksik: FB_API_KEY, FB_EPOSTA, FB_SIFRE');
  }

  const anahtar = `${apiKey}|${eposta}`;
  const simdi = Date.now();
  if (fbTokenOnbellek.token && fbTokenOnbellek.anahtar === anahtar && fbTokenOnbellek.bitis > simdi) {
    return fbTokenOnbellek.token;
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: eposta, password: sifre, returnSecureToken: true }),
    }
  );

  if (!res.ok) {
    const govde = await res.text();
    throw new Error(`Firebase giris hatasi (${res.status}): ${govde.slice(0, 200)}`);
  }

  const veri = await res.json();
  if (!veri.idToken) throw new Error('Firebase giris cevabinda idToken yok');

  const omur = (Number(veri.expiresIn) || 3600) * 1000;
  fbTokenOnbellek = {
    anahtar,
    token: veri.idToken,
    // Suresi dolmadan 5 dakika once yenile.
    bitis: simdi + omur - 5 * 60 * 1000,
  };
  return veri.idToken;
}

async function fbAuthEkle(env, url) {
  try {
    const token = await fbToken(env);
    return `${url}${url.includes('?') ? '&' : '?'}auth=${encodeURIComponent(token)}`;
  } catch (hata) {
    // Gecis donemi: secret'lar henuz eklenmediyse ve kurallar acikken calismaya devam et.
    console.warn(String((hata && hata.message) || hata));
    return url;
  }
}

async function fbIstek(env, yol, secenekler = {}) {
  const temel = `${fbKok(env)}${yol}.json`;
  const sorgu = secenekler.sorgu ? `?${secenekler.sorgu}` : '';
  let res = await fetch(await fbAuthEkle(env, `${temel}${sorgu}`), secenekler.init || {});

  // Token suresi dolmus/iptal edilmisse bir kez yenileyip tekrar dene.
  if (res.status === 401 || res.status === 403) {
    fbTokenOnbellek = { anahtar: '', token: '', bitis: 0 };
    res = await fetch(await fbAuthEkle(env, `${temel}${sorgu}`), secenekler.init || {});
  }
  return res;
}

async function fbOku(env, yol) {
  const res = await fbIstek(env, yol, { sorgu: `ts=${Date.now()}`, init: { cache: 'no-store' } });
  if (!res.ok) throw new Error(`Firebase okuma hatası ${yol}: ${res.status}`);
  return res.json();
}

async function fbYaz(env, yol, veri, yontem = 'PUT') {
  const res = await fbIstek(env, yol, {
    init: {
      method: yontem,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(veri),
    },
  });
  return res.ok;
}

async function fbSil(env, yol) {
  await fbIstek(env, yol, { init: { method: 'DELETE' } });
}

const guvenliAnahtar = (s) => String(s).replace(/[.#$/\[\]]/g, '-');

// ---------------------------------------------------------------------------
// Ayarlar: genel (/Ayarlar) + kişiye özel (/Ayarlar/Profiller/{profil})
// ---------------------------------------------------------------------------
const AYAR_VARSAYILAN = {
  havaAcik: true,
  havaSaati: '09:00',
  ilacAcik: true,
  ilacSaati: '10:00',
  etkinlikAcik: true,
  etkinlikSaati: '10:00',
  minicizAcik: true,
  tekSefer: true,
  ozetBildirim: true,
  namazAcik: true,
  namazVakitleri: NAMAZ_VARSAYILAN_SECIM,
  namazOnce: 0,
  namazIlce: NAMAZ_VARSAYILAN_ILCE,
  namazKonum: NAMAZ_VARSAYILAN_KONUM,
};

async function ayarlariOku(env, profil) {
  const yedek = {
    havaSaati: env.HAVA_SAAT || VARSAYILAN.HAVA_SAAT,
    ilacSaati: env.BILDIRIM_SAAT || VARSAYILAN.BILDIRIM_SAAT,
    etkinlikSaati: env.BILDIRIM_SAAT || VARSAYILAN.BILDIRIM_SAAT,
  };
  let genel = {};
  let ozel = {};
  try {
    genel = (await fbOku(env, '/Ayarlar')) || {};
  } catch (err) {
    console.error('Ayarlar okunamadı, yedek değerler kullanılıyor:', err.message);
  }
  if (profil) {
    try {
      ozel = (await fbOku(env, `/Ayarlar/Profiller/${profil}`)) || {};
    } catch (err) {
      /* profil ayarı yok -> genel */
    }
  }
  const a = { ...AYAR_VARSAYILAN, ...yedek, ...genel, ...ozel };
  const seciliVakitler = Array.isArray(a.namazVakitleri)
    ? a.namazVakitleri.filter((k) => NAMAZ_VAKITLERI.some((v) => v.anahtar === k))
    : NAMAZ_VARSAYILAN_SECIM;
  return {
    havaAcik: a.havaAcik !== false,
    hava: saatDakika(a.havaSaati, yedek.havaSaati),
    ilacAcik: a.ilacAcik !== false,
    ilac: saatDakika(a.ilacSaati, yedek.ilacSaati),
    etkinlikAcik: a.etkinlikAcik !== false,
    etkinlik: saatDakika(a.etkinlikSaati, yedek.etkinlikSaati),
    minicizAcik: a.minicizAcik !== false,
    ozet: a.ozetBildirim !== false && a.tekSefer !== false,
    namazAcik: a.namazAcik !== false,
    namazVakitleri: seciliVakitler,
    namazOnce: Math.max(0, Math.min(60, Number(a.namazOnce) || 0)),
    namazIlce: String(a.namazIlce || env.NAMAZ_ILCE || NAMAZ_VARSAYILAN_ILCE).replace(/[^0-9]/g, '') || NAMAZ_VARSAYILAN_ILCE,
    namazKonum: String(a.namazKonum || NAMAZ_VARSAYILAN_KONUM),
    kaynak: Object.keys(ozel).length ? 'profil' : Object.keys(genel).length ? 'genel' : 'varsayilan',
  };
}

/** Geçmiş anahtarları kişi + saat dilimine göre ayır (iki kişi aynı bildirimi alsın) */
const gecmisAnahtar = (profil, slot, anahtar) => `${profil}__${slot}__${anahtar}`;
const gecmisSlot = (sd) => saatMetin(sd).replace(':', '-');

function profilGecmis(ham, profil, slot) {
  const onEk = `${profil}__${slot}__`;
  const sonuc = {};
  for (const [anahtar, deger] of Object.entries(ham || {})) {
    if (anahtar.startsWith(onEk)) sonuc[anahtar.slice(onEk.length)] = deger;
  }
  return sonuc;
}

// ---------------------------------------------------------------------------
// Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID)
// ---------------------------------------------------------------------------
async function hmac(anahtar, veri) {
  const k = await crypto.subtle.importKey('raw', anahtar, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, veri));
}

async function hkdfCikar(tuz, ikm) {
  // HKDF-Extract = HMAC(salt, IKM)
  return hmac(tuz, ikm);
}

async function hkdfGenislet(prk, bilgi, uzunluk) {
  // Tek blok yeterli (uzunluk <= 32)
  const t = await hmac(prk, birlestir(bilgi, new Uint8Array([1])));
  return t.slice(0, uzunluk);
}

let vapidOnbellek = null;
async function vapidAnahtar(env) {
  if (vapidOnbellek) return vapidOnbellek;
  if (!env.VAPID_JWK) throw new Error('VAPID_JWK tanımlı değil');
  const jwk = typeof env.VAPID_JWK === 'string' ? JSON.parse(env.VAPID_JWK) : env.VAPID_JWK;
  const imza = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const acik = birlestir(new Uint8Array([4]), b64urlCoz(jwk.x), b64urlCoz(jwk.y));
  vapidOnbellek = { imza, acik, acikB64: b64url(acik) };
  return vapidOnbellek;
}

async function vapidJwt(endpoint, env) {
  const { imza } = await vapidAnahtar(env);
  const bas = b64urlMetin(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const gov = b64urlMetin(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: env.VAPID_SUBJECT || VARSAYILAN.VAPID_SUBJECT,
    })
  );
  const veri = kodlayici.encode(`${bas}.${gov}`);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, imza, veri));
  return `${bas}.${gov}.${b64url(sig)}`;
}

async function sifrele(mesaj, p256dh, auth) {
  const uaAcik = b64urlCoz(p256dh); // 65 bayt
  const authGizli = b64urlCoz(auth); // 16 bayt

  const asCift = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asAcik = new Uint8Array(await crypto.subtle.exportKey('raw', asCift.publicKey));
  const uaAnahtar = await crypto.subtle.importKey('raw', uaAcik, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaAnahtar }, asCift.privateKey, 256)
  );

  const prkAnahtar = await hkdfCikar(authGizli, ecdh);
  const ikm = await hkdfGenislet(
    prkAnahtar,
    birlestir(kodlayici.encode('WebPush: info\0'), uaAcik, asAcik),
    32
  );

  const tuz = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hkdfCikar(tuz, ikm);
  const cek = await hkdfGenislet(prk, kodlayici.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfGenislet(prk, kodlayici.encode('Content-Encoding: nonce\0'), 12);

  const duz = birlestir(kodlayici.encode(mesaj), new Uint8Array([2])); // son kayıt işareti
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const sifreli = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, duz)
  );

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);

  return birlestir(tuz, rs, new Uint8Array([asAcik.length]), asAcik, sifreli);
}

async function pushGonder(abonelik, mesaj, env) {
  const { acikB64 } = await vapidAnahtar(env);
  const gövde = await sifrele(JSON.stringify(mesaj), abonelik.keys.p256dh, abonelik.keys.auth);
  const jwt = await vapidJwt(abonelik.endpoint, env);

  const res = await fetch(abonelik.endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Urgency: 'normal',
      Authorization: `vapid t=${jwt}, k=${acikB64}`,
    },
    body: gövde,
  });

  return { basarili: res.ok, durum: res.status, hata: res.ok ? null : (await res.text()).slice(0, 200) };
}

// ---------------------------------------------------------------------------
// KURAL 1: İlaç SKT — 1 hafta kala 1 bildirim
// ---------------------------------------------------------------------------
/** "bugün / yarın / N gün sonra" */
function kalanEtiketi(kalan) {
  return kalan <= 0 ? 'bugün' : kalan === 1 ? 'yarın' : `${kalan} gün sonra`;
}

/**
 * İlaç bildirim gövdesi: "SKT: 30 Aralık 2026 (20 gün sonra)"
 * SKT sadece ay-yıl ise (örn. "04.2031") gün yazılmaz: "SKT: Nisan 2031 (…)"
 */
function ilacGovdesi(skt, bitisMs, kalan) {
  const d = new Date(bitisMs);
  const parcalar = String(skt).trim().split('.');
  const tarih =
    parcalar.length === 2
      ? `${AYLAR[d.getUTCMonth()]} ${d.getUTCFullYear()}`
      : `${d.getUTCDate()} ${AYLAR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return `SKT: ${tarih} (${kalanEtiketi(kalan)})`;
}

async function ilacBekleyenler(env, gecmis) {
  const veri = await fbOku(env, '/IlacTakip');
  if (!veri || typeof veri !== 'object') return [];

  const bugun = bugunMs();
  const liste = [];

  for (const [id, ilac] of Object.entries(veri)) {
    if (!ilac || typeof ilac !== 'object') continue;

    const ad =
      ilac.ad || ilac['ilaç ismi'] || ilac['ilac ismi'] || ilac.name || ilac.ilacAd || ilac.title;
    const skt = ilac.SKT || ilac.skt || ilac.tarih || ilac.date || ilac.expiry;
    if (!ad || !skt) continue;

    const bitis = sktMs(skt);
    if (bitis === null) continue;

    const kalan = Math.round((bitis - bugun) / GUN_MS);
    if (kalan < 0 || kalan > ILAC_ESIK_GUN) continue; // sadece son 1 hafta

    const anahtar = `${guvenliAnahtar(id)}__${guvenliAnahtar(skt)}__7gun`;
    if (gecmis[anahtar]) continue; // bu ilaç için zaten gönderildi

    const metin = ilacGovdesi(skt, bitis, kalan);

    liste.push({
      anahtar,
      tip: 'ilac',
      baslik: `💊 ${ad}`,
      kisa: `${ad} (${kalan === 0 ? 'bugün son gün' : kalan + ' gün'})`,
      govde: metin,
      etiket: `ilac-${guvenliAnahtar(id)}`,
      url: '/#ecza?filtre=warning',
      kalan,
      kayit: { gonderildi: new Date().toISOString(), ad, skt, kalan },
    });
  }

  liste.sort((a, b) => a.kalan - b.kalan);
  return liste;
}

// ---------------------------------------------------------------------------
// KURAL 2: Etkinlik — seçilen hatırlatmalar + o gün (her etkinlik ayrı)
// ---------------------------------------------------------------------------
const TUR_IKON = {
  'Doğum Günü': '🎂',
  'Yıl Dönümü': '💐',
  'Ödeme': '💳',
  'Diğer': '📌',
  'Genel': '📅',
};

/**
 * Etkinlik bildirim gövdesi:
 *   1. "{gün ay haftagünü} ({bugün|yarın|N gün sonra})"  → "26 Mart Cuma (106 gün sonra)"
 *   2. sadece not varsa
 */
function etkinlikGovdesi(tarihMs, kalan, not) {
  const satirlar = [`${uzunTarih(tarihMs)} (${kalanEtiketi(kalan)})`];
  const notTemiz = String(not || '').trim();
  if (notTemiz) satirlar.push(notTemiz.slice(0, 60));
  return satirlar.join('\n');
}

async function etkinlikBekleyenler(env, gecmis) {
  const veri = await fbOku(env, '/Etkinlikler');
  if (!veri || typeof veri !== 'object') return [];

  const bugun = bugunMs();
  const liste = [];

  for (const [id, etk] of Object.entries(veri)) {
    if (!etk || typeof etk !== 'object') continue;

    const ad = String(etk.baslik || etk.ad || '').trim();
    if (!ad || !etk.tarih) continue;

    const tarih = sonrakiTarih(etk, bugun);
    if (tarih === null) continue;

    // Geçerliliği bitmiş seriler bildirim üretmez
    const bitis = bitisTarihi(etk);
    if (bitis !== null && tarih > bitis) continue;

    const kalan = Math.round((tarih - bugun) / GUN_MS);
    if (kalan < 0) continue;

    // Formdaki çoklu seçim (7 / 3 / 1 gün önce). O gün (0) her etkinlikte var.
    const secilen = Array.isArray(etk.hatirlatici)
      ? etk.hatirlatici.map(Number).filter((n) => [1, 3, 7].includes(n))
      : [];
    const gunler = [...new Set([0, ...secilen])].sort((a, b) => b - a);

    const tarihStr = isoGun(tarih);
    const ikon = TUR_IKON[etk.tur] || TUR_IKON.Genel;

    for (const once of gunler) {
      // Sadece o hatırlatmanın günündeyiz (10:00 kontrolü günlük çalışır)
      if (kalan !== once) continue;

      // "hat" öneki: eski kurallardan kalan gecmisi karıştırmasın
      const anahtar = `${guvenliAnahtar(id)}__${tarihStr}__hat${once}`;
      if (gecmis[anahtar]) continue;

      liste.push({
        anahtar,
        tip: 'etkinlik',
        baslik: `${ikon} ${ad}`,
        kisa: `${ad} (${once === 0 ? 'bugün' : once === 1 ? 'yarın' : once + ' gün'})`,
        govde: etkinlikGovdesi(tarih, kalan, etk.not),
        etiket: `etkinlik-${guvenliAnahtar(id)}-${tarihStr}-hat${once}`,
        url: '/#etkinlikler',
        kalan: once,
        kayit: { gonderildi: new Date().toISOString(), ad, tarih: tarihStr, once, tur: etk.tur || '' },
      });
    }
  }

  liste.sort((a, b) => a.kalan - b.kalan);
  return liste;
}

// ---------------------------------------------------------------------------
// KURAL 3: Hava durumu — her sabah 09:00, kalpli şehir
// ---------------------------------------------------------------------------
const HAVA_KODLARI = [
  [0, 0, 'Açık', '☀️', 'Açık'],
  [1, 1, 'Az bulutlu', '🌤️', 'Az bulutlu'],
  [2, 2, 'Parçalı bulutlu', '⛅', 'Parçalı bulutlu'],
  [3, 3, 'Kapalı', '☁️', 'Kapalı'],
  [45, 48, 'Sisli', '🌫️', 'Sisli'],
  [51, 57, 'Çisenti', '🌦️', 'Çisenti bekleniyor'],
  [61, 67, 'Yağmurlu', '🌧️', 'Yağmur bekleniyor'],
  [71, 77, 'Karlı', '❄️', 'Kar bekleniyor'],
  [80, 82, 'Sağanak', '🌧️', 'Sağanak bekleniyor'],
  [85, 86, 'Kar sağanağı', '🌨️', 'Kar sağanağı bekleniyor'],
  [95, 99, 'Gök gürültülü', '⛈️', 'Gök gürültülü sağanak'],
];

function havaKoduBilgi(kod) {
  const k = Number(kod);
  if (!Number.isFinite(k)) return { etiket: 'Bilinmiyor', ikon: '🌡️', cumle: 'Hava durumu' };
  for (const [alt, ust, etiket, ikon, cumle] of HAVA_KODLARI) {
    if (k >= alt && k <= ust) return { etiket, ikon, cumle };
  }
  return { etiket: 'Bilinmiyor', ikon: '🌡️', cumle: 'Hava durumu' };
}

async function havaBekleyen(env, gecmis) {
  const bugunStr = isoGun(bugunMs());
  if (gecmis[bugunStr]) return null;

  const yerler = (await fbOku(env, '/HavaYerleri')) || {};
  const favori = Object.values(yerler).find(
    (y) => y && y.favori === true && y.enlem != null && y.boylam != null
  );
  if (!favori) return null;

  const ad = String(favori.ad || 'Kayıtlı yer');
  const url =
    String(env.HAVA_API || VARSAYILAN.HAVA_API) +
    `?latitude=${encodeURIComponent(favori.enlem)}&longitude=${encodeURIComponent(favori.boylam)}` +
    '&current=temperature_2m,weather_code' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=1';

  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Open-Meteo hatası: ${res.status}`);
  const veri = await res.json();

  const anlik = veri.current || {};
  const gunluk = veri.daily || {};
  const kod = gunluk.weather_code && gunluk.weather_code[0] != null ? gunluk.weather_code[0] : anlik.weather_code;
  const bilgi = havaKoduBilgi(kod);
  const derece = anlik.temperature_2m != null ? Math.round(anlik.temperature_2m) : null;
  const min = gunluk.temperature_2m_min && gunluk.temperature_2m_min[0] != null ? Math.round(gunluk.temperature_2m_min[0]) : null;
  const max = gunluk.temperature_2m_max && gunluk.temperature_2m_max[0] != null ? Math.round(gunluk.temperature_2m_max[0]) : null;
  const yagis =
    gunluk.precipitation_probability_max && gunluk.precipitation_probability_max[0] != null
      ? Math.round(gunluk.precipitation_probability_max[0])
      : null;

  const satirlar = [];
  if (derece != null) satirlar.push(`Şu an ${derece}°`);
  if (min != null && max != null) {
    let gunSatiri = `Bugün ${min}° / ${max}°`;
    if (yagis != null) gunSatiri += ` · Yağış ihtimali %${yagis}`;
    satirlar.push(gunSatiri);
  } else if (yagis != null) {
    satirlar.push(`Yağış ihtimali %${yagis}`);
  }

  return {
    anahtar: bugunStr,
    tip: 'hava',
    baslik: `${bilgi.ikon} ${bilgi.cumle} · ${ad}`,
    kisa: `${ad}: ${bilgi.etiket}`,
    govde: satirlar.join('\n') || bilgi.etiket,
    etiket: `hava-${bugunStr}`,
    url: '/#ana',
    kayit: { gonderildi: new Date().toISOString(), yer: ad, kod, derece, min, max, yagis },
  };
}

// ---------------------------------------------------------------------------
// Namaz vakitleri — Diyanet'ten al, günlük önbellekle
// ---------------------------------------------------------------------------
/** Bugünün namaz vakitlerini getir; /NamazOnbellek/{ilce}/{tarih} üzerinden günlük cache. */
async function namazVakitleriGetir(env, ilce) {
  const ilceKod = String(ilce || NAMAZ_VARSAYILAN_ILCE).replace(/[^0-9]/g, '') || NAMAZ_VARSAYILAN_ILCE;
  const tarih = isoGun(bugunMs()); // YYYY-MM-DD (TR)
  const yol = `/NamazOnbellek/${ilceKod}/${tarih}`;

  const onbellek = await fbOku(env, yol).catch(() => null);
  if (onbellek && onbellek.vakitler && onbellek.tarih === tarih) return onbellek;

  const res = await fetch(`https://ezanvakti.emushaf.net/vakitler/${ilceKod}`, {
    headers: {
      accept: 'application/json',
      'user-agent': 'Mozilla/5.0 (compatible; AilePaneli/1.0)',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Diyanet ${res.status}`);
  const liste = await res.json();
  if (!Array.isArray(liste) || !liste.length) throw new Error('Diyanet verisi boş');

  const [yil, ay, gun] = tarih.split('-');
  const bugunKisa = `${gun}.${ay}.${yil}`;
  const kayit = liste.find((x) => tarihKisaEsit(x && x.MiladiTarihKisa, bugunKisa)) || liste[0];

  const vakitler = {};
  for (const v of NAMAZ_VAKITLERI) {
    const m = String((kayit && kayit[v.alan]) || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) continue;
    const saat = Number(m[1]);
    const dakika = Number(m[2]);
    if (saat > 23 || dakika > 59) continue;
    vakitler[v.anahtar] = { saat, dakika, metin: saatMetin({ saat, dakika }) };
  }
  if (!Object.keys(vakitler).length) throw new Error('Namaz vakitleri çözülemedi');

  const sonuc = { tarih, ilce: ilceKod, vakitler, kaynak: 'Diyanet' };
  await fbYaz(env, yol, sonuc).catch(() => {});
  return sonuc;
}

/** Konumdan sadece ilçeyi al: "İstanbul / Bahçelievler" → "Bahçelievler" */
function ilceAdi(konum) {
  const s = String(konum || '').trim();
  if (!s) return '';
  return s.split('/').pop().trim() || s;
}

/** Namaz bildirimi: başlık "🌇 17:43 - Akşam namazı", gövde "Bahçelievler". */
function namazBildirimi(v, vt, konum, once, gun, etiket) {
  const ilce = ilceAdi(konum);
  const ek = once > 0 ? ` (${once} dk)` : '';
  return {
    baslik: `${v.emoji} ${vt.metin} - ${v.ad} namazı${ek}`,
    govde: ilce,
    kisa: `${v.ad} ${vt.metin}`,
    etiket,
    url: '/#namazvakti',
  };
}

/** Seçili namaz vakti yaklaştıysa / girdiyse bekleyen bildirimleri üret. */
async function namazBekleyenler(env, ayarlar, profil, saat, zorla, gecmis) {
  const secili = new Set(
    Array.isArray(ayarlar.namazVakitleri) ? ayarlar.namazVakitleri : NAMAZ_VARSAYILAN_SECIM
  );
  if (!secili.size) return [];

  const veri = await namazVakitleriGetir(env, ayarlar.namazIlce);
  const gun = veri.tarih;
  const once = Math.max(0, Number(ayarlar.namazOnce) || 0);
  const liste = [];

  for (const v of NAMAZ_VAKITLERI) {
    if (!secili.has(v.anahtar)) continue;
    const vt = veri.vakitler && veri.vakitler[v.anahtar];
    if (!vt) continue;

    const hedefDk = vt.saat * 60 + vt.dakika - once;
    if (hedefDk < 0) continue; // gece yarısını aşan "önce" -> o gün atla
    const hedef = { saat: Math.floor(hedefDk / 60), dakika: hedefDk % 60 };

    if (!zorla && !siradaMiPencere(hedef, saat, 10)) continue;

    const anahtar = gecmisAnahtar(profil, 'namaz', `${gun}-${v.anahtar}`);
    if (gecmis && gecmis[anahtar]) continue;

    liste.push({
      anahtar,
      ...namazBildirimi(v, vt, ayarlar.namazKonum, once, gun, `namaz-${v.anahtar}-${gun}`),
      kayit: { gonderildi: new Date().toISOString(), vakit: v.anahtar, saat: vt.metin, ilce: veri.ilce },
    });
  }
  return liste;
}

// ---------------------------------------------------------------------------
// Bekleyenleri mesajlara çevir (1 tane → tek, çok → özet)
// ---------------------------------------------------------------------------
function mesajaCevir(tip, bekleyenler, ozetBaslik, ozetEtiket, url, ozetle = true) {
  if (!bekleyenler.length) return [];
  if (bekleyenler.length > 1 && !ozetle) {
    return bekleyenler.map((b) => ({
      baslik: b.baslik,
      govde: b.govde,
      etiket: b.etiket,
      url: b.url,
      gecmisYol: tip,
      kayitlar: [{ anahtar: b.anahtar, veri: b.kayit }],
    }));
  }
  if (bekleyenler.length === 1) {
    const b = bekleyenler[0];
    return [
      {
        baslik: b.baslik,
        govde: b.govde,
        etiket: b.etiket,
        url: b.url,
        gecmisYol: tip,
        kayitlar: [{ anahtar: b.anahtar, veri: b.kayit }],
      },
    ];
  }
  const ozet = bekleyenler.slice(0, 4).map((b) => b.kisa).join(', ');
  const kalanAdet = bekleyenler.length - 4;
  return [
    {
      baslik: ozetBaslik(bekleyenler.length),
      govde: kalanAdet > 0 ? `${ozet} ve ${kalanAdet} tane daha` : ozet,
      etiket: ozetEtiket,
      url,
      gecmisYol: tip,
      kayitlar: bekleyenler.map((b) => ({ anahtar: b.anahtar, veri: b.kayit })),
    },
  ];
}

/**
 * Kişi + saate göre hangi bildirimler gönderilecekse hazırlar.
 * Hiçbir şey göndermez / yazmaz — sadece liste döner.
 * zorla=true -> saat kapısını atla (elle deneme için), mükerrer kontrolü yine çalışır.
 */
async function bildirimleriHazirla(env, saat, ayarlar, profil, hatalar, zorla = false, sessiz = false) {
  const mesajlar = [];
  const [gecmisIlac, gecmisEtkinlik, gecmisHava, gecmisNamaz] = await Promise.all([
    fbOku(env, '/BildirimGecmisi/ilac'),
    fbOku(env, '/BildirimGecmisi/etkinlik'),
    fbOku(env, '/BildirimGecmisi/hava'),
    fbOku(env, '/BildirimGecmisi/namaz'),
  ]);

  const havaSlot = gecmisSlot(ayarlar.hava);
  const ilacSlot = gecmisSlot(ayarlar.ilac);
  const etkinlikSlot = gecmisSlot(ayarlar.etkinlik);

  // Hava durumu — Ayarlar'daki saatte (varsayılan 09:00)
  if (!sessiz && ayarlar.havaAcik && (zorla || siradaMi(ayarlar.hava, saat))) {
    try {
      const hava = await havaBekleyen(env, profilGecmis(gecmisHava, profil, havaSlot));
      if (hava) {
        hava.anahtar = gecmisAnahtar(profil, havaSlot, hava.anahtar);
        mesajlar.push(...mesajaCevir('hava', [hava]));
      }
    } catch (err) {
      hatalar.push(`hava (${profil}): ${err.message}`);
    }
  }

  // Etkinlikler — her etkinlik ayrı bildirim (özet bir etkinliği atlamasın)
  if (!sessiz && ayarlar.etkinlikAcik && (zorla || siradaMi(ayarlar.etkinlik, saat))) {
    try {
      const liste = await etkinlikBekleyenler(env, profilGecmis(gecmisEtkinlik, profil, etkinlikSlot));
      for (const b of liste) b.anahtar = gecmisAnahtar(profil, etkinlikSlot, b.anahtar);
      for (const etk of liste) mesajlar.push(...mesajaCevir('etkinlik', [etk]));
    } catch (err) {
      hatalar.push(`etkinlik (${profil}): ${err.message}`);
    }
  }

  // İlaç SKT — istenirse tek özet, istenirse ayrı ayrı
  if (!sessiz && ayarlar.ilacAcik && (zorla || siradaMi(ayarlar.ilac, saat))) {
    try {
      const liste = await ilacBekleyenler(env, profilGecmis(gecmisIlac, profil, ilacSlot));
      for (const b of liste) b.anahtar = gecmisAnahtar(profil, ilacSlot, b.anahtar);
      mesajlar.push(
        ...mesajaCevir(
          'ilac',
          liste,
          (n) => `💊 ${n} ilacın SKT'si yaklaştı`,
          'ilac-skt',
          '/#ecza?filtre=warning',
          ayarlar.ozet
        )
      );
    } catch (err) {
      hatalar.push(`ilac (${profil}): ${err.message}`);
    }
  }

  // Namaz vakitleri — sessiz saatten muaf (İmsak erken olabilir)
  if (ayarlar.namazAcik) {
    try {
      const liste = await namazBekleyenler(env, ayarlar, profil, saat, zorla, gecmisNamaz);
      for (const vt of liste) mesajlar.push(...mesajaCevir('namaz', [vt]));
    } catch (err) {
      hatalar.push(`namaz (${profil}): ${err.message}`);
    }
  }

  return mesajlar;
}

// ---------------------------------------------------------------------------
// Ana akış
// ---------------------------------------------------------------------------
async function calistir(env, secenekler = {}) {
  const saat = trSaati(secenekler.saatSaat, secenekler.saatDakika);
  const sessizBitis = Number(env.SESSIZ_BITIS || VARSAYILAN.SESSIZ_BITIS);
  const sessiz = saat.saat < sessizBitis;

  const sonuc = {
    saat: saat.metin,
    tarih: saat.tarih,
    sessiz,
    abonelik: 0,
    profiller: [],
    bekleyen: [],
    mesaj: 0,
    gonderilen: 0,
    hatalar: [],
  };

  // Sessiz saatte hava/ilaç/etkinlik bekletilir; namaz vakitleri yine gider.
  if (sessiz && !secenekler.zorla) {
    sonuc.not = `Sessiz saat (${saat.metin}). Hava/ilaç/etkinlik ${sessizBitis}:00'te gider; namaz vakitleri yine gönderilir.`;
  }

  const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
  const cihazlar = Object.entries(abonelikler).filter(
    ([, a]) => a && a.endpoint && a.keys && a.keys.p256dh && a.keys.auth
  );
  sonuc.abonelik = cihazlar.length;

  if (!cihazlar.length) {
    sonuc.not = 'Kayıtlı cihaz yok. Uygulamadan bildirimi açman gerekir.';
    return sonuc;
  }

  // Aynı profili kullanan cihazlar tek grup; her profil kendi saatlerini kullanır.
  const gruplar = new Map();
  for (const [cihazId, abonelik] of cihazlar) {
    const profil = profilAdi(abonelik.profil);
    if (!gruplar.has(profil)) gruplar.set(profil, []);
    gruplar.get(profil).push([cihazId, abonelik]);
  }

  for (const [profil, grup] of gruplar) {
    const ayarlar = await ayarlariOku(env, profil);
    sonuc.profiller.push({
      profil,
      kaynak: ayarlar.kaynak,
      hava: saatMetin(ayarlar.hava),
      ilac: saatMetin(ayarlar.ilac),
      etkinlik: saatMetin(ayarlar.etkinlik),
      namaz: ayarlar.namazAcik
        ? `${(ayarlar.namazVakitleri || []).join(', ') || 'vakit yok'} — ${ayarlar.namazOnce > 0 ? ayarlar.namazOnce + ' dk önce' : 'tam vaktinde'} (${ayarlar.namazKonum})`
        : 'kapalı',
      cihaz: grup.length,
    });

    const mesajlar = await bildirimleriHazirla(
      env,
      saat,
      ayarlar,
      profil,
      sonuc.hatalar,
      !!secenekler.zorla,
      sessiz && !secenekler.zorla
    );
    sonuc.mesaj += mesajlar.length;
    sonuc.bekleyen.push(...mesajlar.map((m) => `${profil}: ${m.baslik} — ${m.govde}`));

    for (const mesaj of mesajlar) {
      const gövde = {
        baslik: mesaj.baslik,
        govde: mesaj.govde,
        etiket: mesaj.etiket,
        url: mesaj.url,
        icon: '/assets/ikon-192.png',
        badge: '/assets/favicon-64.png',
      };

      let mesajGitti = false;
      for (const [cihazId, abonelik] of grup) {
        try {
          const sonucPush = await pushGonder(abonelik, gövde, env);
          if (sonucPush.basarili) {
            sonuc.gonderilen++;
            mesajGitti = true;
          } else if (sonucPush.durum === 404 || sonucPush.durum === 410) {
            await fbSil(env, `/PushAbonelikleri/${cihazId}`);
            sonuc.hatalar.push(`cihaz silindi (${sonucPush.durum}): ${cihazId}`);
          } else {
            sonuc.hatalar.push(`${cihazId}: ${sonucPush.durum} ${sonucPush.hata || ''}`);
          }
        } catch (err) {
          sonuc.hatalar.push(`${cihazId}: ${err.message}`);
        }
      }

      if (mesajGitti) {
        for (const k of mesaj.kayitlar) {
          await fbYaz(env, `/BildirimGecmisi/${mesaj.gecmisYol}/${k.anahtar}`, k.veri);
        }
      }
    }
  }

  if (!sonuc.mesaj && !sonuc.not) sonuc.not = 'Gönderilecek yeni bildirim yok.';
  return sonuc;
}

/** Sadece "şu an ne gönderilirdi" listesi — hiçbir şey göndermez, yazmaz */
async function bekleyenleriListele(env, saat) {
  const hatalar = [];
  const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
  const profiller = new Set(Object.values(abonelikler).map((a) => profilAdi(a && a.profil)));
  if (!profiller.size) profiller.add('mustafa');

  const mesajlar = [];
  for (const profil of profiller) {
    const ayarlar = await ayarlariOku(env, profil);
    const hazir = await bildirimleriHazirla(env, saat, ayarlar, profil, hatalar);
    for (const m of hazir) {
      mesajlar.push({ profil, baslik: m.baslik, govde: m.govde, url: m.url, tip: m.gecmisYol });
    }
  }
  return {
    saat: trSaati(saat.saat, saat.dakika),
    mesajSayisi: mesajlar.length,
    mesajlar,
    hatalar,
  };
}

async function testGonder(env) {
  const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
  const cihazlar = Object.entries(abonelikler).filter(([, a]) => a && a.endpoint);
  if (!cihazlar.length) return { hata: 'Kayıtlı cihaz yok.' };

  const sonuclar = [];
  for (const [cihazId, abonelik] of cihazlar) {
    const r = await pushGonder(
      abonelik,
      {
        baslik: '🔔 Test bildirimi',
        govde: 'Her şey çalışıyor. Bu bildirim telefonuna ulaştıysa sistem hazır.',
        etiket: 'test',
        url: '/#ana',
        icon: '/assets/ikon-192.png',
        badge: '/assets/favicon-64.png',
      },
      env
    );
    sonuclar.push({ cihaz: cihazId, ...r });
    if (r.durum === 404 || r.durum === 410) await fbSil(env, `/PushAbonelikleri/${cihazId}`);
  }
  return { saat: trSaati().metin, sonuclar };
}

/** /deneme için: tek bildirimi sadece istenen profile yolla (geçmişe yazmaz). */
async function denemeGonder(env, profil, bildirim) {
  const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
  const hedefler = Object.entries(abonelikler).filter(
    ([, a]) =>
      a && a.endpoint && a.keys && a.keys.p256dh && a.keys.auth && profilAdi(a.profil) === profil
  );
  const sonuclar = [];
  for (const [cihazId, abonelik] of hedefler) {
    const r = await pushGonder(
      abonelik,
      { ...bildirim, icon: '/assets/ikon-192.png', badge: '/assets/favicon-64.png' },
      env
    );
    sonuclar.push({ cihaz: cihazId, ...r });
    if (r.durum === 404 || r.durum === 410) await fbSil(env, `/PushAbonelikleri/${cihazId}`);
  }
  return {
    hedef: hedefler.length,
    gonderilen: sonuclar.filter((x) => x.basarili).length,
    sonuclar,
  };
}

// ---------------------------------------------------------------------------
// MiniÇiz — tek aktif çizimi karşı cihaza anlık gönder
// (sessiz saat kuralı burada geçerli değil: kullanıcı gönder diye basıyor)
// ---------------------------------------------------------------------------
const MINICIZ_YOL = '/MiniCiz';
const MINICIZ_MAX_BOYUT = 3000000; // Firebase düğümü + makul güvenlik sınırı
const MINICIZ_BILDIRIM = {
  baslik: '🎨 Eşin çizim gönderdi',
  govde: 'Görmek için dokun',
  url: '/#miniciz?paylasim=1',
};

async function minicizGonder(env, istek) {
  let istekVeri;
  try {
    istekVeri = await istek.json();
  } catch (_) {
    return json({ hata: 'Geçersiz istek gövdesi.' }, 400);
  }

  const gonderen = String(istekVeri.gonderen || '').trim();
  const zaman = Number(istekVeri.zaman);
  if (!gonderen || !Number.isFinite(zaman)) {
    return json({ hata: 'gonderen ve zaman zorunlu.' }, 400);
  }

  const kayit = await fbOku(env, MINICIZ_YOL);
  if (
    !kayit ||
    kayit.gonderen !== gonderen ||
    Number(kayit.zaman) !== zaman ||
    typeof kayit.cizim !== 'string' ||
    !/^data:image\/(png|jpeg);base64,/i.test(kayit.cizim) ||
    kayit.cizim.length > MINICIZ_MAX_BOYUT
  ) {
    return json({ hata: 'Geçerli bir MiniÇiz gönderimi bulunamadı.' }, 404);
  }

  // Çok eski bir kaydın tekrar bildirim üretmesini engelle (saat farkına tolerans)
  if (Math.abs(Date.now() - zaman) > 30 * 60 * 1000) {
    return json({ hata: 'Bu gönderim çok eski.' }, 400);
  }

  // Aynı gönderim için tekrar tetiklenirse (çift tıklama / retry) ikinci bildirim yok
  const gecmisYol = `/BildirimGecmisi/miniciz/${zaman}`;
  const once = await fbOku(env, gecmisYol);
  if (once) {
    return json({ not: 'Bu gönderim zaten bildirildi.', gonderen, zaman, gonderilen: 0 });
  }

  const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
  const gonderenProfil = profilAdi(abonelikler[gonderen] && abonelikler[gonderen].profil);
  const ayarlar = await ayarlariOku(env, gonderenProfil);
  if (!ayarlar.minicizAcik) {
    return json({ not: 'MiniÇiz bildirimleri kapalı.', gonderen, zaman, gonderilen: 0 });
  }
  const cihazlar = Object.entries(abonelikler).filter(
    ([cihazId, a]) =>
      cihazId !== gonderen &&
      a &&
      a.endpoint &&
      a.keys &&
      a.keys.p256dh &&
      a.keys.auth
  );

  const sonuc = { gonderen, zaman, abonelik: cihazlar.length, gonderilen: 0, hatalar: [] };
  if (!cihazlar.length) {
    sonuc.not = 'Çizim kaydedildi ama gönderen dışında kayıtlı cihaz yok.';
    return json(sonuc);
  }

  const mesaj = {
    ...MINICIZ_BILDIRIM,
    etiket: 'miniciz-paylasim', // aynı etiket: yeni gönderim eski bildirimin yerine geçer
    icon: '/assets/ikon-192.png',
    badge: '/assets/favicon-64.png',
  };

  for (const [cihazId, abonelik] of cihazlar) {
    try {
      const pushSonuc = await pushGonder(abonelik, mesaj, env);
      if (pushSonuc.basarili) {
        sonuc.gonderilen++;
      } else if (pushSonuc.durum === 404 || pushSonuc.durum === 410) {
        await fbSil(env, `/PushAbonelikleri/${cihazId}`);
        sonuc.hatalar.push(`cihaz silindi (${pushSonuc.durum}): ${cihazId}`);
      } else {
        sonuc.hatalar.push(`${cihazId}: ${pushSonuc.durum} ${pushSonuc.hata || ''}`);
      }
    } catch (err) {
      sonuc.hatalar.push(`${cihazId}: ${err.message}`);
    }
  }

  if (sonuc.gonderilen > 0) {
    await fbYaz(env, gecmisYol, {
      gonderildi: new Date().toISOString(),
      gonderen,
      zaman,
      abonelik: cihazlar.length,
      gonderilen: sonuc.gonderilen,
    });
  }

  return json(sonuc);
}

// ---------------------------------------------------------------------------
// Sinema Kutusu — TMDB / OMDb proxy
// Anahtarlar yalnızca Worker secret'larında durur; tarayıcıya hiç gönderilmez.
// ---------------------------------------------------------------------------
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_LOGO = 'https://image.tmdb.org/t/p/w92';

function tmdbKimlik(env) {
  const t = String(env.TMDB_TOKEN || '').trim();
  if (!t) return null;
  // v4 read access token "ey..." ile başlar; v3 API key ise query parameter olarak gider
  return /^ey[A-Za-z0-9_-]+\./.test(t) ? { tur: 'bearer', deger: t } : { tur: 'key', deger: t };
}

async function tmdbIste(env, yol, parametreler = {}) {
  const kimlik = tmdbKimlik(env);
  if (!kimlik) throw new Error('TMDB_TOKEN tanımlı değil');
  const u = new URL(TMDB_BASE + yol);
  Object.entries(parametreler).forEach(([anahtar, deger]) => {
    if (deger !== undefined && deger !== null && deger !== '') u.searchParams.set(anahtar, String(deger));
  });
  const basliklar = { accept: 'application/json' };
  if (kimlik.tur === 'bearer') basliklar.Authorization = `Bearer ${kimlik.deger}`;
  else u.searchParams.set('api_key', kimlik.deger);

  const res = await fetch(u.toString(), { headers: basliklar });
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

async function tmdbAra(env, q, tip) {
  const yol = tip === 'dizi' ? '/search/tv' : '/search/movie';
  let veri = await tmdbIste(env, yol, { query: q, language: 'tr-TR', include_adult: 'false', page: 1 });
  let sonuclar = Array.isArray(veri.results) ? veri.results : [];
  // Türkçe arama boş dönerse İngilizce ile tekrar dene
  if (!sonuclar.length) {
    veri = await tmdbIste(env, yol, { query: q, language: 'en-US', include_adult: 'false', page: 1 });
    sonuclar = Array.isArray(veri.results) ? veri.results : [];
  }
  return sonuclar.slice(0, 10).map((x) => ({
    id: x.id,
    tip,
    ad: x.title || x.name || '',
    orijinalAd: x.original_title || x.original_name || '',
    yil: String(x.release_date || x.first_air_date || '').slice(0, 4),
    afis: x.poster_path ? TMDB_LOGO + x.poster_path : '',
  }));
}

function secFragman(videolar) {
  const uygun = (videolar || []).filter((v) => v && v.site === 'YouTube' && v.key);
  if (!uygun.length) return null;
  const sec = (dil, tip) => uygun
    .filter((v) => v.type === tip && (!dil || v.iso_639_1 === dil))
    .sort((a, b) => Number(b.official) - Number(a.official) || String(a.published_at || '').localeCompare(String(b.published_at || '')))[0];

  for (const dil of ['tr', 'en']) {
    for (const tip of ['Trailer', 'Teaser', 'Clip']) {
      const v = sec(dil, tip);
      if (v) return { key: v.key, dil, ad: v.name || '' };
    }
  }
  const herhangi = sec('', 'Trailer');
  return herhangi ? { key: herhangi.key, dil: herhangi.iso_639_1 || '', ad: herhangi.name || '' } : null;
}

function saglayicilar(liste) {
  return (liste || []).map((p) => ({
    id: p.provider_id,
    ad: p.provider_name || '',
    logo: p.logo_path ? TMDB_LOGO + p.logo_path : '',
  }));
}

function neredeBilgisi(TR) {
  if (!TR) return null;
  return {
    bolge: 'TR',
    izle: saglayicilar(TR.flatrate),
    kirala: saglayicilar(TR.rent),
    satinAl: saglayicilar(TR.buy),
    link: TR.link || '',
    kaynak: 'JustWatch',
  };
}

async function omdbIste(env, imdbId) {
  if (!env.OMDB_KEY) return null;
  const u = new URL('https://www.omdbapi.com/');
  u.searchParams.set('i', imdbId);
  u.searchParams.set('apikey', String(env.OMDB_KEY).trim());
  const res = await fetch(u.toString());
  if (!res.ok) return null;
  const j = await res.json();
  if (j.Response === 'False') return null;
  const p = parseFloat(j.imdbRating);
  return Number.isFinite(p) ? p : null;
}

async function tmdbDetay(env, tip, id) {
  const yol = tip === 'dizi' ? `/tv/${id}` : `/movie/${id}`;
  const ek = tip === 'dizi' ? 'external_ids,watch/providers,seasons' : 'external_ids,watch/providers';

  let d = await tmdbIste(env, yol, { language: 'tr-TR', append_to_response: ek });
  // TMDB'de Türkçe özet/başlık boş gelebilir -> sadece eksik alanları İngilizce ile doldur
  if (!d.overview || !(d.title || d.name)) {
    try {
      const en = await tmdbIste(env, yol, { language: 'en-US', append_to_response: ek });
      if (!d.overview) d.overview = en.overview;
      if (!d.title && !d.name) { d.title = en.title; d.name = en.name; }
      if (!d.release_date) d.release_date = en.release_date;
      if (!d.first_air_date) d.first_air_date = en.first_air_date;
    } catch (err) { /* İngilizce fallback başarısız: Türkçe/boş ile devam */ }
  }

  let videolar = [];
  try { videolar = (await tmdbIste(env, `${yol}/videos`)).results || []; } catch (err) { /* fragman yok */ }

  const imdbId = (d.external_ids && d.external_ids.imdb_id) || '';
  let imdbPuan = null;
  if (imdbId) {
    try { imdbPuan = await omdbIste(env, imdbId); } catch (err) { /* puan elle girilir */ }
  }

  const TR = d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results.TR;

  const sonuc = {
    id: Number(d.id) || Number(id),
    tip,
    ad: d.title || d.name || '',
    orijinalAd: d.original_title || d.original_name || '',
    afis: d.poster_path ? TMDB_LOGO + d.poster_path : '',
    ozet: d.overview || '',
    imdbId,
    imdbPuan,
    cikisTarihi: d.release_date || d.first_air_date || '',
    sureDk: tip === 'dizi' ? ((d.episode_run_time || [])[0] || 0) : (d.runtime || 0),
    turler: (d.genres || []).map((g) => g.name),
    nerede: neredeBilgisi(TR),
    fragman: secFragman(videolar),
    sezonlar: null,
  };

  if (tip === 'dizi') {
    const sezonlar = [];
    const ham = (d.seasons || []).filter((s) => Number(s.season_number) > 0).slice(0, 30);
    for (const s of ham) {
      let bolumler = [];
      try {
        const sd = await tmdbIste(env, `${yol}/season/${s.season_number}`, { language: 'tr-TR' });
        bolumler = (sd.episodes || []).map((e) => ({
          no: e.episode_number,
          ad: e.name || `${e.episode_number}. Bölüm`,
          izlendi: false,
          izlenmeTarihi: null,
        }));
      } catch (err) { /* sezon detayı alınamadı */ }
      if (!bolumler.length) {
        const adet = Number(s.episode_count) || 0;
        bolumler = Array.from({ length: adet }, (_, i) => ({
          no: i + 1, ad: `${i + 1}. Bölüm`, izlendi: false, izlenmeTarihi: null,
        }));
      }
      sezonlar.push({ no: Number(s.season_number), ad: s.name || `Sezon ${s.season_number}`, bolumler });
    }
    sonuc.sezonlar = sezonlar;
  }

  return sonuc;
}

// ---------------------------------------------------------------------------
// HTTP arayüzü (test / durum)
// ---------------------------------------------------------------------------
export default {
  async scheduled(_kontrol, env, ctx) {
    ctx.waitUntil(
      calistir(env).catch((err) => console.error('zamanlanmış görev hatası:', err.message))
    );
  },

  async fetch(istek, env) {
    const url = new URL(istek.url);
    const yol = url.pathname.replace(/\/+$/, '') || '/';

    // Tarayıcıdan JSON POST yapıldığında CORS preflight gelir
    if (istek.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_BASLIKLARI });
    }

    // Sinema Kutusu — TMDB / OMDb proxy. TEST_TOKEN gerekmez, anahtarlar secret.
    if (yol === '/api/tmdb/ara' || yol === '/api/tmdb/detay' || yol === '/api/omdb') {
      if (istek.method !== 'GET') return json({ hata: 'GET gerekli.' }, 405);
      try {
        if (yol === '/api/tmdb/ara') {
          if (!env.TMDB_TOKEN) return json({ hata: 'TMDB_TOKEN tanımlı değil', anahtarYok: true }, 503);
          const q = String(url.searchParams.get('q') || '').trim().slice(0, 120);
          const tip = String(url.searchParams.get('tip') || 'film') === 'dizi' ? 'dizi' : 'film';
          if (!q) return json({ hata: 'q gerekli.' }, 400);
          return json(await tmdbAra(env, q, tip));
        }
        if (yol === '/api/tmdb/detay') {
          if (!env.TMDB_TOKEN) return json({ hata: 'TMDB_TOKEN tanımlı değil', anahtarYok: true }, 503);
          const tip = String(url.searchParams.get('tip') || 'film') === 'dizi' ? 'dizi' : 'film';
          const id = String(url.searchParams.get('id') || '').replace(/[^0-9]/g, '');
          if (!id) return json({ hata: 'id gerekli.' }, 400);
          return json(await tmdbDetay(env, tip, id));
        }
        if (yol === '/api/omdb') {
          if (!env.OMDB_KEY) return json({ hata: 'OMDB_KEY tanımlı değil', anahtarYok: true }, 503);
          const imdb = String(url.searchParams.get('imdb') || '').replace(/[^0-9a-zA-Z]/g, '');
          if (!/^tt\d+$/i.test(imdb)) return json({ hata: 'geçerli imdb id gerekli.' }, 400);
          const puan = await omdbIste(env, imdb);
          return json({ imdb, imdbPuan: puan });
        }
      } catch (err) {
        return json({ hata: err.message }, 500);
      }
    }

    // MiniÇiz anlık gönderimi: TEST_TOKEN gerekmez (çizim Firebase'de doğrulanır)
    if (yol === '/miniciz') {
      if (istek.method !== 'POST') {
        return json({ hata: 'POST gerekli.' }, 405);
      }
      try {
        return await minicizGonder(env, istek);
      } catch (err) {
        return json({ hata: err.message }, 500);
      }
    }

    if (yol === '/' || yol === '') {
      const saat = trSaati();
      const ayarlar = await ayarlariOku(env, null);
      return json({
        servis: 'aile-paneli-bildirim',
        durum: 'çalışıyor',
        saat: `${saat.metin} (TR)`,
        tarih: saat.tarih,
        mod: saat.saat < Number(env.SESSIZ_BITIS || VARSAYILAN.SESSIZ_BITIS) ? 'sessiz saat' : 'aktif',
        ayarlarKaynagi: ayarlar.kaynak,
        kurallar: {
          hava: `${saatMetin(ayarlar.hava)} — kalpli şehir`,
          ilac: `${saatMetin(ayarlar.ilac)} — SKT'ye 1 hafta kala (1 kez)`,
          etkinlik: `${saatMetin(ayarlar.etkinlik)} — seçili günler (1 hafta / 3 gün / 1 gün önce) + o gün, her etkinlik ayrı`,
          namaz: ayarlar.namazAcik
            ? `${(ayarlar.namazVakitleri || []).join(', ') || 'vakit yok'} — ${ayarlar.namazOnce > 0 ? ayarlar.namazOnce + ' dk önce' : 'tam vaktinde'} (${ayarlar.namazKonum})`
            : 'kapalı',
        },
        // teşhis: değerleri göstermeden sadece "tanımlı mı" bilgisi
        tokenVarMi: !!env.TEST_TOKEN,
        vapidVarMi: !!env.VAPID_JWK,
        tmdbVarMi: !!env.TMDB_TOKEN,
        omdbVarMi: !!env.OMDB_KEY,
        sinemaApi: '/api/tmdb/ara?q=...&tip=film  |  /api/tmdb/detay?tip=film&id=...  |  /api/omdb?imdb=tt...',
        ipucu: 'MiniÇiz anlık gönderim: POST /miniciz (token yok)  |  Test: /test?token=...  Durum: /durum?token=...  Deneme: /bekleyen?token=...  Namaz: /namaz?token=...&ilce=9541  Hava: /hava?token=...&gonder=1  Deneme push: /deneme?token=...&tip=etkinlik|ilac|namaz|miniciz&profil=mustafa&gonder=1',
      });
    }

    const token = url.searchParams.get('token') || '';
    if (!env.TEST_TOKEN || token !== env.TEST_TOKEN) {
      return json(
        {
          hata: 'yetkisiz',
          // teşhis: iki ihtimali ayırt etmek için (değer gösterilmez)
          tokenVarMi: !!env.TEST_TOKEN,
          tokenGeldiMi: !!token,
          ipucu: !env.TEST_TOKEN
            ? 'TEST_TOKEN gizli anahtarı Worker\'da tanımlı değil. Settings > Variables and Secrets > Add (Secret) + Deploy.'
            : !token
              ? 'Adreste ?token=... kısmı yok. Örnek: /test?token=aile2026'
              : 'Adresteki token, TEST_TOKEN değeriyle aynı değil. Büyük/küçük harf ve boşluklara dikkat.',
        },
        401
      );
    }

    // ?saat=10&dakika=30 veya ?saat=10:30 -> o saatteymiş gibi davran (deneme/teşhis)
    const saatParamHam = (url.searchParams.get('saat') || '').trim();
    let saatSaat;
    let saatDakika;
    if (saatParamHam.includes(':')) {
      const [s, d] = saatParamHam.split(':').map(Number);
      if (Number.isInteger(s) && s >= 0 && s <= 23) saatSaat = s;
      if (Number.isInteger(d) && d >= 0 && d <= 59) saatDakika = d;
    } else {
      const s = parseInt(saatParamHam, 10);
      if (Number.isInteger(s) && s >= 0 && s <= 23) saatSaat = s;
      const d = parseInt(url.searchParams.get('dakika'), 10);
      if (Number.isInteger(d) && d >= 0 && d <= 59) saatDakika = d;
    }
    const denemeSaati = Number.isInteger(saatSaat) ? trSaati(saatSaat, saatDakika) : trSaati();

    try {
      if (yol === '/test') return json(await testGonder(env));
      if (yol === '/bekleyen') return json(await bekleyenleriListele(env, denemeSaati));
      if (yol === '/durum') {
        const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
        const gecmis = (await fbOku(env, '/BildirimGecmisi')) || {};
        const ilacGecmis = (gecmis && gecmis.ilac) || {};
        const etkinlikGecmis = (gecmis && gecmis.etkinlik) || {};
        const havaGecmis = (gecmis && gecmis.hava) || {};
        const namazGecmis = (gecmis && gecmis.namaz) || {};
        const tumu = [
          ...Object.values(ilacGecmis),
          ...Object.values(etkinlikGecmis),
          ...Object.values(havaGecmis),
          ...Object.values(namazGecmis),
        ];
        return json({
          saat: trSaati(),
          abonelikSayisi: Object.keys(abonelikler).length,
          gecmisKayit: tumu.length,
          gecmisDetay: {
            ilac: Object.keys(ilacGecmis).length,
            etkinlik: Object.keys(etkinlikGecmis).length,
            hava: Object.keys(havaGecmis).length,
            namaz: Object.keys(namazGecmis).length,
          },
          sonGonderimler: tumu
            .sort((a, b) => String(b && b.gonderildi).localeCompare(String(a && a.gonderildi)))
            .slice(0, 8),
        });
      }
      if (yol === '/namaz') {
        const ilce = (url.searchParams.get('ilce') || '').trim() || undefined;
        const veri = await namazVakitleriGetir(env, ilce);
        const secili = (await ayarlariOku(env, null)).namazVakitleri;
        return json({
          ...veri,
          simdi: trSaati().metin,
          seciliVakitler: secili,
          vakitListesi: NAMAZ_VAKITLERI.map((v) => ({
            anahtar: v.anahtar,
            ad: v.ad,
            secili: secili.includes(v.anahtar),
            saat: (veri.vakitler && veri.vakitler[v.anahtar] && veri.vakitler[v.anahtar].metin) || null,
          })),
        });
      }
      if (yol === '/hava') {
        // Teşhis/deneme: hava bildirimini tek başına göster (?gonder=1 ile telefonlara yolla).
        // Geçmişe kayıt yazmaz; gerçek 09:00 gönderimini etkilemez.
        const hava = await havaBekleyen(env, {});
        if (!hava) {
          return json({ hata: 'Favori (kalpli) şehir yok ya da hava verisi alınamadı.' }, 404);
        }
        if (url.searchParams.get('gonder') !== '1') {
          return json({ hava, simdi: trSaati().metin });
        }
        const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
        const profilParam = String(url.searchParams.get('profil') || '').trim();
        const cihazlar = Object.entries(abonelikler).filter(
          ([, a]) =>
            a &&
            a.endpoint &&
            a.keys &&
            a.keys.p256dh &&
            a.keys.auth &&
            (!profilParam || profilAdi(a.profil) === profilAdi(profilParam))
        );
        if (!cihazlar.length) {
          return json({ hata: `${profilParam || 'Tüm profiller'} için kayıtlı cihaz yok.`, hava }, 404);
        }
        const gövde = {
          baslik: hava.baslik,
          govde: hava.govde,
          etiket: hava.etiket,
          url: hava.url,
          icon: '/assets/ikon-192.png',
          badge: '/assets/favicon-64.png',
        };
        const sonuclar = [];
        for (const [cihazId, abonelik] of cihazlar) {
          const r = await pushGonder(abonelik, gövde, env);
          sonuclar.push({ cihaz: cihazId, ...r });
          if (r.durum === 404 || r.durum === 410) {
            await fbSil(env, `/PushAbonelikleri/${cihazId}`);
          }
        }
        return json({
          hava,
          simdi: trSaati().metin,
          gonderilen: sonuclar.filter((x) => x.basarili).length,
          sonuclar,
        });
      }
      if (yol === '/deneme') {
        // Tek tip bildirimi tek profile gönder (varsayılan: etkinlik + mustafa).
        // Geçmişe yazmaz; gerçek gönderimleri etkilemez.
        //   /deneme?token=...&tip=etkinlik&profil=mustafa&gonder=1
        //   /deneme?token=...&tip=ilac&profil=mustafa&gonder=1
        //   /deneme?token=...&tip=namaz&profil=mustafa&gonder=1
        //   /deneme?token=...&tip=miniciz&profil=mustafa&gonder=1
        const tip = String(url.searchParams.get('tip') || 'etkinlik').toLowerCase();
        const profil = profilAdi(url.searchParams.get('profil') || 'mustafa');
        const bugun = bugunMs();
        const idParam = String(url.searchParams.get('id') || '').trim();
        const siraHam = parseInt(url.searchParams.get('sira') || '0', 10);
        const sira = Number.isInteger(siraHam) && siraHam >= 0 ? siraHam : 0;
        const adaylar = [];

        if (tip === 'miniciz') {
          const bildirim = {
            ...MINICIZ_BILDIRIM,
            etiket: `miniciz-deneme-${isoGun(bugun)}`,
          };
          if (url.searchParams.get('gonder') !== '1') {
            return json({ tip, bildirim, profil, simdi: trSaati().metin });
          }
          const g = await denemeGonder(env, profil, bildirim);
          if (!g.hedef) {
            return json({ hata: `${profil} profiline kayıtlı cihaz yok.`, tip, bildirim }, 404);
          }
          return json({
            tip,
            bildirim,
            profil,
            simdi: trSaati().metin,
            gonderilen: g.gonderilen,
            sonuclar: g.sonuclar,
            gecmiseYazmadi: true,
          });
        }

        if (tip === 'namaz') {
          const ayarlar = await ayarlariOku(env, profil);
          const veri = await namazVakitleriGetir(env, ayarlar.namazIlce);
          const istenen = new Set(
            Array.isArray(ayarlar.namazVakitleri) && ayarlar.namazVakitleri.length
              ? ayarlar.namazVakitleri
              : NAMAZ_VAKITLERI.map((v) => v.anahtar)
          );
          const vakitParam = String(url.searchParams.get('vakit') || '').toLowerCase();
          const simdi = trSaati();
          const simdiDk = simdi.saat * 60 + simdi.dakika;
          let vakit = vakitParam ? NAMAZ_VAKITLERI.find((v) => v.anahtar === vakitParam) : null;
          if (!vakit) {
            const aday = NAMAZ_VAKITLERI.filter((v) => istenen.has(v.anahtar) && veri.vakitler[v.anahtar]);
            vakit =
              aday.find((v) => {
                const vt = veri.vakitler[v.anahtar];
                return vt.saat * 60 + vt.dakika >= simdiDk;
              }) ||
              aday[aday.length - 1];
          }
          if (!vakit || !veri.vakitler[vakit.anahtar]) {
            return json({ hata: 'Vakit bulunamadı.' }, 404);
          }
          const vt = veri.vakitler[vakit.anahtar];
          const onceHam = parseInt(url.searchParams.get('once'), 10);
          const once = Number.isInteger(onceHam) && onceHam >= 0 ? onceHam : ayarlar.namazOnce;
          const bildirim = namazBildirimi(
            vakit,
            vt,
            ayarlar.namazKonum,
            once,
            veri.tarih,
            `namaz-deneme-${vakit.anahtar}-${veri.tarih}`
          );
          const kayit = {
            vakit: vakit.anahtar,
            ad: vakit.ad,
            saat: vt.metin,
            ilce: veri.ilce,
            konum: ayarlar.namazKonum,
            once,
          };

          if (url.searchParams.get('gonder') !== '1') {
            return json({ tip, bildirim, kayit, profil, simdi: simdi.metin });
          }
          const g = await denemeGonder(env, profil, bildirim);
          if (!g.hedef) {
            return json({ hata: `${profil} profiline kayıtlı cihaz yok.`, tip, bildirim, kayit }, 404);
          }
          return json({
            tip,
            bildirim,
            kayit,
            profil,
            simdi: simdi.metin,
            gonderilen: g.gonderilen,
            sonuclar: g.sonuclar,
            gecmiseYazmadi: true,
          });
        }

        if (tip === 'etkinlik') {
          const veri = (await fbOku(env, '/Etkinlikler')) || {};
          for (const [id, etk] of Object.entries(veri)) {
            if (!etk || typeof etk !== 'object') continue;
            const ad = String(etk.baslik || etk.ad || '').trim();
            if (!ad || !etk.tarih) continue;
            const tarih = sonrakiTarih(etk, bugun);
            if (tarih === null) continue;
            const bitis = bitisTarihi(etk);
            if (bitis !== null && tarih > bitis) continue;
            const kalan = Math.round((tarih - bugun) / GUN_MS);
            if (kalan < 0) continue;
            adaylar.push({ id, ad, tarihMs: tarih, kalan, etk });
          }
          adaylar.sort((a, b) => a.tarihMs - b.tarihMs || a.ad.localeCompare(b.ad, 'tr'));
        } else if (tip === 'ilac') {
          const veri = (await fbOku(env, '/IlacTakip')) || {};
          for (const [id, ilac] of Object.entries(veri)) {
            if (!ilac || typeof ilac !== 'object') continue;
            const ad =
              ilac.ad || ilac['ilaç ismi'] || ilac['ilac ismi'] || ilac.name || ilac.ilacAd || ilac.title;
            const skt = ilac.SKT || ilac.skt || ilac.tarih || ilac.date || ilac.expiry;
            if (!ad || !skt) continue;
            const bitis = sktMs(String(skt));
            if (bitis === null) continue;
            const kalan = Math.round((bitis - bugun) / GUN_MS);
            if (kalan < 0) continue;
            adaylar.push({ id, ad: String(ad), tarihMs: bitis, kalan, skt: String(skt) });
          }
          adaylar.sort((a, b) => a.tarihMs - b.tarihMs || a.ad.localeCompare(b.ad, 'tr'));
        } else {
          return json({ hata: 'Desteklenen tipler: tip=etkinlik, tip=ilac, tip=namaz, tip=miniciz.' }, 400);
        }

        if (!adaylar.length) return json({ hata: 'Uygun kayıt bulunamadı.' }, 404);
        const adayOzet = adaylar.map((a, i) => ({
          sira: i,
          id: a.id,
          ad: a.ad,
          tarih: isoGun(a.tarihMs),
          kalan: a.kalan,
          ...(a.skt ? { skt: a.skt } : {}),
        }));
        const secilen = idParam ? adaylar.find((a) => a.id === idParam) : adaylar[sira];
        if (!secilen) {
          return json({ hata: 'İstenen kayıt bulunamadı (geçmişte kalmış olabilir).', adaylar: adayOzet }, 404);
        }

        let bildirim;
        if (tip === 'etkinlik') {
          const ikon = TUR_IKON[secilen.etk.tur] || TUR_IKON.Genel;
          bildirim = {
            baslik: `${ikon} ${secilen.ad}`,
            govde: etkinlikGovdesi(secilen.tarihMs, secilen.kalan, secilen.etk.not),
            etiket: `etkinlik-deneme-${guvenliAnahtar(secilen.id)}-${isoGun(secilen.tarihMs)}`,
            url: '/#etkinlikler',
          };
        } else {
          bildirim = {
            baslik: `💊 ${secilen.ad}`,
            govde: ilacGovdesi(secilen.skt, secilen.tarihMs, secilen.kalan),
            etiket: `ilac-deneme-${guvenliAnahtar(secilen.id)}`,
            url: '/#ecza?filtre=warning',
          };
        }
        const kayitOzet = {
          id: secilen.id,
          ad: secilen.ad,
          tarih: isoGun(secilen.tarihMs),
          kalan: secilen.kalan,
        };

        if (url.searchParams.get('gonder') !== '1') {
          return json({ tip, bildirim, kayit: kayitOzet, adaylar: adayOzet, profil, simdi: trSaati().metin });
        }

        const abonelikler = (await fbOku(env, '/PushAbonelikleri')) || {};
        const hedefler = Object.entries(abonelikler).filter(
          ([, a]) =>
            a && a.endpoint && a.keys && a.keys.p256dh && a.keys.auth && profilAdi(a.profil) === profil
        );
        if (!hedefler.length) {
          return json({ hata: `${profil} profiline kayıtlı cihaz yok.`, tip, bildirim, kayit: kayitOzet }, 404);
        }

        const gövde = {
          ...bildirim,
          icon: '/assets/ikon-192.png',
          badge: '/assets/favicon-64.png',
        };
        const sonuclar = [];
        for (const [cihazId, abonelik] of hedefler) {
          const r = await pushGonder(abonelik, gövde, env);
          sonuclar.push({ cihaz: cihazId, ...r });
          if (r.durum === 404 || r.durum === 410) {
            await fbSil(env, `/PushAbonelikleri/${cihazId}`);
          }
        }
        return json({
          tip,
          bildirim,
          kayit: kayitOzet,
          profil,
          simdi: trSaati().metin,
          gonderilen: sonuclar.filter((x) => x.basarili).length,
          sonuclar,
          gecmiseYazmadi: true,
        });
      }
      if (yol === '/calistir') {
        return json(
          await calistir(env, {
            zorla: url.searchParams.get('zorla') === '1',
            saatSaat,
            saatDakika,
          })
        );
      }
    } catch (err) {
      return json({ hata: err.message }, 500);
    }

    return json({ hata: 'bilinmeyen yol' }, 404);
  },
};
