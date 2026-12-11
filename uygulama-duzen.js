/* ============================================================================
   UYGULAMA DÜZENİ
   Ana sayfa kartları ile sol menü arasındaki taşıma / sıralama / gizleme.
   Aynı dosya hem index.html hem pages/ayarlar.html tarafından yüklenir.

   Depolama (localStorage, aynı köken):
     uygulamaDuzeni = { ana: [anahtar...], menu: [anahtar...], gizli: [anahtar...] }

   Sabit öğeler: Ana Sayfa (menüde en üstte) ve Ayarlar (menüde en altta).
   Bu dosya yalnızca veriyi okur/yazar; çizim sayfalarda yapılır.
   ========================================================================== */
(function () {
  'use strict';

  var ADLAR = {
    alisveris: 'Alışveriş Listesi',
    alparslan: 'Alparslan',
    klinik: 'Klinik Monitör',
    ecza: 'Ecza Dolabı',
    sinema: 'Sinema Kutusu',
    televizyon: 'Televizyon',
    nobettakip: 'Nöbet Takip',
    namazvakti: 'Namaz Vakti',
    etkinlikler: 'Etkinlikler',
    miniciz: 'MiniÇiz'
  };

  // Varsayılan yerleşim: kartlar ana sayfada, Etkinlikler/MiniÇiz menüde.
  var VARSAYILAN_ANA = [
    'alisveris', 'alparslan', 'klinik', 'ecza',
    'sinema', 'televizyon', 'nobettakip', 'namazvakti'
  ];
  var VARSAYILAN_MENU = ['etkinlikler', 'miniciz'];

  var ANAHTAR = 'uygulamaDuzeni';
  var GRUPLAR = ['ana', 'menu', 'gizli'];

  function kopyala(d) {
    return {
      ana: (d && Array.isArray(d.ana) ? d.ana : []).slice(),
      menu: (d && Array.isArray(d.menu) ? d.menu : []).slice(),
      gizli: (d && Array.isArray(d.gizli) ? d.gizli : []).slice()
    };
  }

  // Her uygulama tam olarak bir grupta ve bir kez yer alsın.
  function duzelt(ham) {
    var d = kopyala(ham);
    var sonuc = { ana: [], menu: [], gizli: [] };
    var gorulen = {};

    GRUPLAR.forEach(function (g) {
      d[g].forEach(function (k) {
        if (ADLAR[k] && !gorulen[k]) {
          gorulen[k] = true;
          sonuc[g].push(k);
        }
      });
    });

    // Eksik kalanlar varsayılan yerine döner.
    Object.keys(ADLAR).forEach(function (k) {
      if (gorulen[k]) return;
      if (VARSAYILAN_MENU.indexOf(k) >= 0) sonuc.menu.push(k);
      else sonuc.ana.push(k);
    });

    return sonuc;
  }

  function eskiAyarlardanUret() {
    var d = { ana: VARSAYILAN_ANA.slice(), menu: VARSAYILAN_MENU.slice(), gizli: [] };
    function gizle(k) {
      if (!ADLAR[k]) return;
      GRUPLAR.forEach(function (g) {
        var i = d[g].indexOf(k);
        if (i >= 0) d[g].splice(i, 1);
      });
      d.gizli.push(k);
    }
    try {
      JSON.parse(localStorage.getItem('appGizliListesi') || '[]').forEach(gizle);
    } catch (e) { /* yoksay */ }
    try {
      JSON.parse(localStorage.getItem('menuGizliListesi') || '[]').forEach(gizle);
    } catch (e) { /* yoksay */ }
    return d;
  }

  function oku() {
    var ham = null;
    try {
      ham = JSON.parse(localStorage.getItem(ANAHTAR) || 'null');
    } catch (e) {
      ham = null;
    }
    var gecerli = ham && typeof ham === 'object' &&
      Array.isArray(ham.ana) && Array.isArray(ham.menu) && Array.isArray(ham.gizli);
    if (gecerli) return duzelt(ham);

    // Eski ayrı listeler varsa yeni düzene bir kez taşı ve kalıntıları sil.
    var d = duzelt(eskiAyarlardanUret());
    try {
      localStorage.setItem(ANAHTAR, JSON.stringify(d));
      ['appGizliListesi', 'menuGizliListesi', 'appSirasi', 'menuSirasi', 'uygulamaYeri']
        .forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* yoksay */ }
    return d;
  }

  function yaz(d) {
    var temiz = duzelt(d);
    try {
      localStorage.setItem(ANAHTAR, JSON.stringify(temiz));
    } catch (e) { /* yoksay */ }
    return temiz;
  }

  function grupBul(d, key) {
    for (var i = 0; i < GRUPLAR.length; i++) {
      if (d[GRUPLAR[i]].indexOf(key) >= 0) return GRUPLAR[i];
    }
    return null;
  }

  function cikar(d, key) {
    GRUPLAR.forEach(function (g) {
      var i = d[g].indexOf(key);
      if (i >= 0) d[g].splice(i, 1);
    });
  }

  // Bir uygulamayı hedef gruba taşı. konum verilmezse sona eklenir.
  function tasi(d, key, hedef, konum) {
    if (!ADLAR[key] || GRUPLAR.indexOf(hedef) < 0) return d;
    var yeni = kopyala(d);
    cikar(yeni, key);
    var liste = yeni[hedef];
    var yer = (typeof konum === 'number' && konum >= 0 && konum <= liste.length)
      ? konum : liste.length;
    liste.splice(yer, 0, key);
    return yeni;
  }

  // Grup içinde yukarı/aşağı kaydır (yon: -1 / +1).
  function kaydir(d, key, yon) {
    var yeni = kopyala(d);
    var g = grupBul(yeni, key);
    if (!g) return yeni;
    var liste = yeni[g];
    var i = liste.indexOf(key);
    var j = i + yon;
    if (i < 0 || j < 0 || j >= liste.length) return yeni;
    liste.splice(i, 1);
    liste.splice(j, 0, key);
    return yeni;
  }

  function digerGrup(g) {
    return g === 'menu' ? 'ana' : 'menu';
  }

  window.AileUygulamaDuzeni = {
    ADLAR: ADLAR,
    VARSAYILAN_ANA: VARSAYILAN_ANA.slice(),
    VARSAYILAN_MENU: VARSAYILAN_MENU.slice(),
    ANAHTAR: ANAHTAR,
    oku: oku,
    yaz: yaz,
    duzelt: duzelt,
    grupBul: grupBul,
    tasi: tasi,
    kaydir: kaydir,
    digerGrup: digerGrup
  };
})();
