/* ==========================================================================
   Aile Paneli - Merkezi giris katmani
   --------------------------------------------------------------------------
   - Tek aile hesabi ile Firebase Authentication oturumu acar (sifre ekrani).
   - Oturum cihazda kalir (localStorage); her acilista sifre sorulmaz.
   - Realtime Database'e giden fetch isteklerine otomatik "auth=<idToken>"
     parametresini ekler. Boylece tum sayfalar tek yerden korunur.
   - Eski Firebase SDK'larini (v8 / v9 compat) kullanan sayfalar da ayni
     oturumu gorur.

   Sayfalarda kullanim:
     <script src="/fb-auth.js"></script>   (Firebase SDK'larindan sonra)
     window.fbHazir  -> giris tamamlaninca cozulur (user dondurur)
     window.fbToken() -> gecerli idToken dondurur
     window.fbCikis() -> oturumu kapatir
   ========================================================================== */
(function () {
  'use strict';

  var SDK_MOD = 'https://www.gstatic.com/firebasejs/10.8.0/';
  var AILE_EPOSTA = 'aile@dagci-paneli.com';

  var AYARLAR = {
    apiKey: 'AIzaSyDnQu-jsNadZqBh8Ez5GOYF9drpaeltbus',
    authDomain: 'dagci-ailesi.firebaseapp.com',
    databaseURL: 'https://dagci-ailesi-default-rtdb.firebaseio.com',
    projectId: 'dagci-ailesi',
    storageBucket: 'dagci-ailesi.firebasestorage.app'
  };

  // Sadece aile veritabanina dokunuyoruz. Baska projeler (or. aile-paneli-1959)
  // kendi anahtarlariyla calismaya devam eder.
  var RTDB_DESEN = /^https?:\/\/dagci-ailesi-default-rtdb\.(?:firebaseio\.com|firebasedatabase\.app)(?:[\/?#]|$)/i;

  var appMod = null;
  var authMod = null;
  var auth = null;
  // Sayfada v8 / v9-compat SDK varsa kimligi onunla yonetiriz. Boylece ayni
  // sayfada iki ayri auth ornegi yarisip oturumu silmez.
  var eskiAuth = null;
  var baslatiliyor = false;
  var hazirCozuldu = false;
  var hazirCoz = null;
  var hazirRed = null;

  // ----------------------------------------------------------------------
  // 1) Disari acilan soz (promise) ve API
  // ----------------------------------------------------------------------
  window.fbHazir = new Promise(function (coz, red) {
    hazirCoz = coz;
    hazirRed = red;
  });
  // Kimse "unhandled rejection" gormesin diye bos bir yakalayici ekliyoruz.
  window.fbHazir.catch(function () {});
  window.fbKullanici = null;

  window.fbToken = function () {
    return window.fbHazir.then(function (kullanici) {
      return kullanici.getIdToken();
    });
  };

  window.fbCikis = function () {
    function bitir() { location.reload(); }
    try {
      if (eskiAuth) {
        return eskiAuth.signOut().then(bitir, bitir);
      }
      if (authMod && auth) {
        return authMod.signOut(auth).then(bitir, bitir);
      }
    } catch (e) { /* asagida yenile */ }
    bitir();
  };

  // ----------------------------------------------------------------------
  // 2) fetch yamasi: RTDB isteklerine idToken ekle
  // ----------------------------------------------------------------------
  if (typeof window.fetch === 'function') {
    var orijinalFetch = window.fetch.bind(window);
    window.fetch = function (girdi, secenek) {
      var url = typeof girdi === 'string'
        ? girdi
        : (girdi && girdi.url) || '';

      if (!RTDB_DESEN.test(url) || /[?&]auth=/.test(url)) {
        return orijinalFetch(girdi, secenek);
      }

      return window.fbHazir.then(function (kullanici) {
        return kullanici.getIdToken();
      }).then(function (token) {
        var temiz = url.split('#')[0];
        var yeniUrl = temiz + (temiz.indexOf('?') >= 0 ? '&' : '?') +
          'auth=' + encodeURIComponent(token);

        if (typeof girdi === 'string') {
          return orijinalFetch(yeniUrl, secenek);
        }
        try {
          return orijinalFetch(new Request(yeniUrl, girdi), secenek);
        } catch (e) {
          return orijinalFetch(girdi, secenek);
        }
      });
    };
  }

  // ----------------------------------------------------------------------
  // 3) Sayfada zaten yuklu bir Firebase SDK varsa (v8 / v9 compat) ayni
  //    ayarlarla varsayilan uygulamayi hemen olustur. Kimlik yonetimini de
  //    o SDK'ya birak; boylece ayni oturum deposunu iki SDK itismez.
  // ----------------------------------------------------------------------
  (function eskiSdkHazirla() {
    try {
      if (!window.firebase || typeof window.firebase.initializeApp !== 'function') return;
      var apps = window.firebase.apps || [];
      if (!apps.length) {
        window.firebase.initializeApp(AYARLAR);
      }

      // Auth modulu yuklu olan sayfalarda (v8: alparslan) giris ekrani ve
      // oturum bu SDK uzerinden yonetilir. Kalicilik varsayilan (IndexedDB);
      // v10 sayfalari da ayni kaydi okur.
      if (typeof window.firebase.auth === 'function') {
        eskiAuth = window.firebase.auth();
      }
    } catch (e) {
      // SDK surumu farkli olabilir; asil giris akisi yine de calisir.
    }
  })();

  // ----------------------------------------------------------------------
  // 4) Giris ekrani (arayuz)
  // ----------------------------------------------------------------------
  var stil = null;
  var katman = null;
  var form = null;
  var sifreGirdi = null;
  var girisButon = null;
  var hataKutu = null;
  var mesgul = false;

  function stilEkle() {
    if (stil || !document.head) return;
    stil = document.createElement('style');
    stil.textContent = [
      '#fbGirisKatmani{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:20px;',
      'background:linear-gradient(160deg,#F7F4EF 0%,#EFEAE1 55%,#E3E9E1 100%);color:#4A3B32;',
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;box-sizing:border-box;}',
      '#fbGirisKatmani *{box-sizing:border-box;}',
      '#fbGirisKatmani .fbg-kart{width:100%;max-width:352px;background:#FCFBFA;border:1px solid #EAE5DE;border-radius:22px;',
      'box-shadow:0 24px 70px rgba(74,59,50,.17);padding:30px 26px 22px;text-align:center;animation:fbgGir .25s ease-out;}',
      '@keyframes fbgGir{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
      '#fbGirisKatmani .fbg-ikon{width:60px;height:60px;margin:0 auto 14px;border-radius:50%;background:#E7EEE7;',
      'display:flex;align-items:center;justify-content:center;color:#73836F;flex:none;}',
      '#fbGirisKatmani h1{font-size:21px;line-height:1.2;margin:0 0 6px;font-weight:800;letter-spacing:-.2px;color:#4A3B32;}',
      '#fbGirisKatmani .fbg-alt{font-size:13.5px;line-height:1.45;margin:0 0 20px;color:#8C7A6B;}',
      '#fbGirisKatmani .fbg-etiket{display:block;text-align:left;font-size:12px;font-weight:700;letter-spacing:.04em;',
      'text-transform:uppercase;color:#8C7A6B;margin:0 0 7px 2px;}',
      '#fbGirisKatmani .fbg-sifre-kutu{position:relative;margin-bottom:10px;}',
      '#fbGirisKatmani .fbg-girdi{width:100%;padding:14px 54px 14px 15px;border:1.5px solid #E1DAD1;border-radius:14px;',
      'background:#FFFFFF;font-size:16px;color:#4A3B32;outline:none;transition:border-color .15s,box-shadow .15s;}',
      '#fbGirisKatmani .fbg-girdi:focus{border-color:#8A9A86;box-shadow:0 0 0 4px rgba(138,154,134,.16);}',
      '#fbGirisKatmani .fbg-goz{position:absolute;right:6px;top:50%;transform:translateY(-50%);border:0;background:transparent;',
      'color:#8C7A6B;font-size:12px;font-weight:700;padding:9px 11px;border-radius:10px;cursor:pointer;font-family:inherit;}',
      '#fbGirisKatmani .fbg-goz:hover{background:#F3EFE8;color:#4A3B32;}',
      '#fbGirisKatmani .fbg-hata{display:none;text-align:left;font-size:12.5px;line-height:1.4;color:#B23A2E;',
      'background:#FBEBE8;border:1px solid #F2D2CC;border-radius:10px;padding:9px 11px;margin:0 0 10px;}',
      '#fbGirisKatmani .fbg-hata.acik{display:block;}',
      '#fbGirisKatmani .fbg-buton{width:100%;padding:14px;border:0;border-radius:14px;background:#8A9A86;color:#FFFFFF;',
      'font-size:16px;font-weight:800;font-family:inherit;cursor:pointer;transition:background .15s,transform .05s;}',
      '#fbGirisKatmani .fbg-buton:hover{background:#73836F;}',
      '#fbGirisKatmani .fbg-buton:active{transform:scale(.992);}',
      '#fbGirisKatmani .fbg-buton:disabled{opacity:.62;cursor:default;}',
      '#fbGirisKatmani .fbg-dip{font-size:11.5px;line-height:1.4;margin:16px 0 0;color:#A7988A;word-break:break-all;}',
      '#fbGirisKatmani .fbg-tekrar{display:none;margin-top:12px;}',
      '#fbGirisKatmani .fbg-tekrar.acik{display:block;}',
      '#fbGirisKatmani .fbg-yukleniyor{font-size:13.5px;color:#8C7A6B;margin-top:4px;}',
      '#fbGirisKatmani .fbg-yukle{padding:4px 0 6px;color:#8C7A6B;font-size:13.5px;}',
      '#fbGirisKatmani .fbg-yukle p{margin:0;font-size:13.5px;}',
      '#fbGirisKatmani .fbg-spin{width:26px;height:26px;margin:2px auto 12px;border:2.5px solid #E3EAE2;',
      'border-top-color:#8A9A86;border-radius:50%;animation:fbgDon 1s linear infinite;}',
      '@keyframes fbgDon{to{transform:rotate(360deg)}}',
      '#fbCikisBtn{position:fixed;right:10px;bottom:10px;z-index:9998;width:38px;height:38px;border-radius:50%;',
      'border:1px solid rgba(74,59,50,.14);background:rgba(255,255,255,.78);-webkit-backdrop-filter:blur(8px);',
      'backdrop-filter:blur(8px);color:#8C7A6B;display:none;align-items:center;justify-content:center;cursor:pointer;',
      'box-shadow:0 4px 14px rgba(74,59,50,.14);opacity:.5;transition:opacity .15s,background .15s;padding:0;}',
      '#fbCikisBtn:hover{opacity:1;background:#FFFFFF;}',
      '#fbCikisBtn svg{width:17px;height:17px;}'
    ].join('');
    document.head.appendChild(stil);
  }

  function kilitIkonu(boyut) {
    return '<svg width="' + boyut + '" height="' + boyut + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="4" y="10" width="16" height="10" rx="2.5"></rect>' +
      '<path d="M8 10V7a4 4 0 0 1 8 0v3"></path>' +
      '<circle cx="12" cy="15" r="1.15" fill="currentColor" stroke="none"></circle></svg>';
  }

  function arayuzKur() {
    if (katman) return;
    stilEkle();

    katman = document.createElement('div');
    katman.id = 'fbGirisKatmani';
    katman.innerHTML =
      '<div class="fbg-kart">' +
        '<div class="fbg-ikon">' + kilitIkonu(27) + '</div>' +
        '<h1>Aile Paneli</h1>' +
        '<div class="fbg-yukle" id="fbgYukle">' +
          '<div class="fbg-spin"></div>' +
          '<p>Oturum kontrol ediliyor&hellip;</p>' +
        '</div>' +
        '<div id="fbgGovde" style="display:none">' +
          '<p class="fbg-alt">Devam etmek i&ccedil;in aile &scedil;ifresini gir.</p>' +
          '<form id="fbgForm" novalidate>' +
            '<label class="fbg-etiket" for="fbgSifre">&Scedil;ifre</label>' +
            '<div class="fbg-sifre-kutu">' +
              '<input class="fbg-girdi" id="fbgSifre" type="password" name="password" ' +
                'autocomplete="current-password" enterkeyhint="go" placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;" required>' +
              '<button class="fbg-goz" id="fbgGoz" type="button" aria-label="&Scedil;ifreyi g&ouml;ster">G&ouml;ster</button>' +
            '</div>' +
            '<div class="fbg-hata" id="fbgHata" role="alert" aria-live="polite"></div>' +
            '<button class="fbg-buton" id="fbgGiris" type="submit">Giri&#351; Yap</button>' +
          '</form>' +
          '<button class="fbg-buton fbg-tekrar" id="fbgTekrar" type="button">Tekrar Dene</button>' +
          '<p class="fbg-dip">Hesap: ' + AILE_EPOSTA + '</p>' +
        '</div>' +
      '</div>';

    (document.body || document.documentElement).appendChild(katman);

    form = katman.querySelector('#fbgForm');
    sifreGirdi = katman.querySelector('#fbgSifre');
    girisButon = katman.querySelector('#fbgGiris');
    hataKutu = katman.querySelector('#fbgHata');
    var goz = katman.querySelector('#fbgGoz');
    var tekrar = katman.querySelector('#fbgTekrar');

    form.addEventListener('submit', function (olay) {
      olay.preventDefault();
      girisYap();
    });

    goz.addEventListener('click', function () {
      var gizli = sifreGirdi.type === 'password';
      sifreGirdi.type = gizli ? 'text' : 'password';
      goz.textContent = gizli ? 'Gizle' : 'Göster';
      goz.setAttribute('aria-label', gizli ? 'Şifreyi gizle' : 'Şifreyi göster');
      sifreGirdi.focus();
    });

    tekrar.addEventListener('click', function () {
      tekrar.classList.remove('acik');
      hataTemizle();
      yuklemeGoster();
      baslat();
    });

    cikisButonuEkle();

    if (window.matchMedia && !window.matchMedia('(pointer: coarse)').matches) {
      try { sifreGirdi.focus(); } catch (e) {}
    }
  }

  function hataYaz(mesaj) {
    if (!hataKutu) return;
    hataKutu.textContent = mesaj;
    hataKutu.classList.add('acik');
  }

  function hataTemizle() {
    if (!hataKutu) return;
    hataKutu.textContent = '';
    hataKutu.classList.remove('acik');
  }

  function girisEkrani(acik) {
    if (!katman) return;
    katman.style.display = acik ? 'flex' : 'none';
  }

  function yuklemeGoster() {
    var y = document.getElementById('fbgYukle');
    var g = document.getElementById('fbgGovde');
    if (y) y.style.display = 'block';
    if (g) g.style.display = 'none';
  }

  function girisFormuGoster() {
    var y = document.getElementById('fbgYukle');
    var g = document.getElementById('fbgGovde');
    if (y) y.style.display = 'none';
    if (g) g.style.display = 'block';
  }

  function cikisButonuEkle() {
    if (!document.body || document.getElementById('fbCikisBtn')) return;
    var cikis = document.createElement('button');
    cikis.id = 'fbCikisBtn';
    cikis.type = 'button';
    cikis.title = 'Oturumu kapat';
    cikis.setAttribute('aria-label', 'Oturumu kapat');
    cikis.innerHTML = kilitIkonu(17);
    cikis.addEventListener('click', function () {
      if (window.confirm('Oturumu kapatmak istiyor musun?')) window.fbCikis();
    });
    document.body.appendChild(cikis);
    oturumGoster(!!window.fbKullanici);
  }

  function oturumGoster(acik) {
    var btn = document.getElementById('fbCikisBtn');
    if (btn) btn.style.display = acik ? 'flex' : 'none';
  }

  function mesgulAyarla(deger, metin) {
    mesgul = deger;
    if (!girisButon) return;
    girisButon.disabled = deger;
    girisButon.textContent = metin || (deger ? 'Giriş yapılıyor…' : 'Giriş Yap');
  }

  function hataMesaji(hata) {
    var kod = (hata && hata.code) || '';
    if (kod === 'auth/wrong-password' || kod === 'auth/invalid-credential' || kod === 'auth/invalid-login-credentials') {
      return 'Şifre hatalı. Tekrar dene.';
    }
    if (kod === 'auth/user-not-found') {
      return 'Aile hesabı bulunamadı.';
    }
    if (kod === 'auth/too-many-requests') {
      return 'Çok fazla deneme yapıldı. Biraz bekleyip tekrar dene.';
    }
    if (kod === 'auth/network-request-failed') {
      return 'İnternet bağlantısı kurulamadı.';
    }
    if (kod === 'auth/invalid-api-key' || kod === 'auth/api-key-not-valid') {
      return 'Firebase ayarı geçersiz. Yöneticiye haber ver.';
    }
    if (kod === 'auth/operation-not-allowed') {
      return 'E-posta/şifre girişi Firebase\'de kapalı.';
    }
    return 'Giriş yapılamadı. Tekrar dene.';
  }

  function girisYap() {
    if ((!eskiAuth && (!authMod || !auth)) || mesgul) {
      if (!eskiAuth && !authMod) hataYaz('Bağlantı henüz hazır değil, bir saniye sonra tekrar dene.');
      return;
    }
    var sifre = sifreGirdi ? sifreGirdi.value : '';
    if (!sifre) {
      hataYaz('Şifreyi yaz.');
      if (sifreGirdi) sifreGirdi.focus();
      return;
    }

    hataTemizle();
    mesgulAyarla(true);

    var girisSozu = eskiAuth
      ? eskiAuth.signInWithEmailAndPassword(AILE_EPOSTA, sifre)
      : authMod.signInWithEmailAndPassword(auth, AILE_EPOSTA, sifre);

    girisSozu.then(function () {
      // Tum SDK'lar ve sayfa ilk istekleri temiz bir oturumla baslasin.
      if (sifreGirdi) sifreGirdi.value = '';
      mesgulAyarla(true, 'Giriş başarılı…');
      setTimeout(function () { location.reload(); }, 180);
    }).catch(function (hata) {
      mesgulAyarla(false);
      hataYaz(hataMesaji(hata));
      if (sifreGirdi) {
        sifreGirdi.select();
      }
    });
  }

  // ----------------------------------------------------------------------
  // 5) Firebase'i baslat, oturum durumunu izle
  // ----------------------------------------------------------------------
  function oturumDinle(kullanici) {
    if (kullanici) {
      window.fbKullanici = kullanici;
      girisEkrani(false);
      oturumGoster(true);
      oturumHazir(kullanici);
    } else {
      window.fbKullanici = null;
      oturumGoster(false);
      girisEkrani(true);
      girisFormuGoster();
      mesgulAyarla(false);
      hataTemizle();
      baslatiliyor = false;
    }
  }

  function oturumHatasi() {
    baslatiliyor = false;
    girisEkrani(true);
    girisFormuGoster();
    hataYaz('Oturum kontrol edilemedi. Tekrar dene.');
  }

  function baslat() {
    if (baslatiliyor) return;
    baslatiliyor = true;

    // Sayfada v8 / v9-compat auth varsa onunla devam et (tek kimlik kaynagi).
    if (eskiAuth) {
      try {
        eskiAuth.onAuthStateChanged(oturumDinle, oturumHatasi);
      } catch (e) {
        oturumHatasi();
      }
      return;
    }

    Promise.all([
      import(SDK_MOD + 'firebase-app.js'),
      import(SDK_MOD + 'firebase-auth.js')
    ]).then(function (mods) {
      appMod = mods[0];
      authMod = mods[1];

      var app;
      try {
        app = appMod.getApp();
      } catch (e) {
        app = appMod.initializeApp(AYARLAR);
      }

      // IndexedDB kaliciligi: v8 SDK (Alparslan) da oturumu burada tutuyor.
      // setPersistence cagirmiyoruz; o cagri sekmeler arasi yarista kayitli
      // oturumu silebiliyor.
      try {
        auth = authMod.initializeAuth(app, {
          persistence: authMod.indexedDBLocalPersistence
        });
      } catch (e) {
        // Sayfa bizden once auth'u baslattiysa mevcut ornegi kullan.
        auth = authMod.getAuth(app);
      }

      authMod.onAuthStateChanged(auth, oturumDinle, oturumHatasi);
    }).catch(function () {
      baslatiliyor = false;
      if (!katman) arayuzKur();
      girisEkrani(true);
      girisFormuGoster();
      mesgulAyarla(false);
      hataYaz('Firebase\'e bağlanılamadı. İnternetini kontrol et.');
      var tekrar = document.getElementById('fbgTekrar');
      if (tekrar) tekrar.classList.add('acik');
    });
  }

  function oturumHazir(kullanici) {
    if (hazirCozuldu) return;
    hazirCozuldu = true;
    hazirCoz(kullanici);
  }

  // ----------------------------------------------------------------------
  // 6) Baslat
  // ----------------------------------------------------------------------
  function kur() {
    arayuzKur();
    // Script <head> icinde calistigi icin katman once <html> altina eklenir.
    // Body hazir olunca dogru yere tasi.
    if (document.body && katman && katman.parentNode !== document.body) {
      document.body.appendChild(katman);
    }
    cikisButonuEkle();
    oturumGoster(!!window.fbKullanici);
  }

  // Giris ekranini hemen kur ve Firebase'i hemen yuklemeye basla.
  arayuzKur();
  baslat();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', kur);
  } else {
    kur();
  }
})();
