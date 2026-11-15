# Aile Paneli

## Klasör yapısı

```
C:\Users\musta\aile-paneli\
├─ index.html          <- ANA SAYFA + router (header / footer sabit)
├─ manifest.json       <- ana ekran uygulaması tanımı (bildirim için gerekli)
├─ sw.js               <- service worker: gelen push'u telefonda gösterir
├─ sunucu.js           <- yerel sunucu (fetch/iframe sorunsuz çalışsın diye)
├─ baslat.bat          <- çift tıkla: sunucuyu açar + tarayıcıyı açar
├─ assets\             <- uygulama ikonları (favicon / apple-touch-icon)
│  ├─ ikon.png         <- 512x512 şeffaf, kaynak ikon
│  ├─ ikon-192.png
│  ├─ apple-touch-icon.png
│  └─ favicon-64.png
├─ bildirim\           <- telefon bildirim servisi (Cloudflare Worker)
│  ├─ worker.js        <- 15 dk'da bir çalışır, push gönderir (gizli anahtar YOK)
│  └─ KURULUM.md       <- adım adım kurulum
└─ pages\              <- uygulama sayfaları (ayrı ayrı)
   ├─ ecza.html
   ├─ alisveris.html
   ├─ alparslan.html
   ├─ klinik.html
   ├─ sinema.html
   ├─ televizyon.html
   ├─ etkinlikler.html
   └─ nobettakip.html
```

## İkon

- Kaynak: Gemini ile üretilen görsel. Beyaz boşlukları kırpıldı, sadece karakterler kaldı (`202,374 - 822,966`), kare yapıldı, kenarlarda ~%4,5 pay var.
- Arka plan **şeffaf** (kenarlardan flood fill ile temizlendi), yüzlerin içi delinmedi.
- `index.html` içinde `<link rel="icon">` ve `<link rel="apple-touch-icon">` ile bağlı. Sadece sekme + "Ana Ekrana Ekle" simgesi olarak kullanılıyor.
- Yeniden üretmek için gereken araçlar geçici klasördeydi; ikonu değiştirmek istersen `assets/` içindeki PNG'leri aynı isimlerle değiştirmen yeterli.

## Çalıştırma

`baslat.bat` dosyasına çift tıkla → `http://localhost:8080` açılır.
(veya terminalde: `node sunucu.js`)

> Dosyaya çift tıklayıp `file://` ile açma. O zaman sunucu yok, iframe/fetch düzgün çalışmaz.

## Sayfalar nasıl bağlanıyor?

`index.html` içindeki router `UYGULAMALAR` listesine bakıyor:

```js
const UYGULAMALAR = {
  'Ecza Dolabı': { ad: 'ecza', baslik: 'Ecza Dolabı', dosya: 'pages/ecza.html' },
  ...
};
```

- `dosya: 'pages/xxx.html'` → o dosya iframe olarak açılır.
- `dosya: null` → "henüz eklenmedi" uyarısı verir, ana sayfada kalır.

Yeni sayfa eklemek için:

1. `pages\` içine `foo.html` koy (kendi CSS/JS'i serbest, tam sayfa olabilir).
2. `index.html` içindeki `UYGULAMALAR` listesine satır ekle:
   `'Foo': { ad: 'foo', baslik: 'Foo', dosya: 'pages/foo.html' }`
3. Butonu varsa `data-uygulama="Foo"` olmalı.

## Linkler / geri tuşu

- `#ana` → ana sayfa
- `#ecza` → ecza dolabı
- Telefonun geri tuşu ve tarayıcı geri tuşu çalışır.
- Alt sayfadayken header'da "Geri" butonu çıkar.

## Alt sayfa (pages/*.html) kuralları

- Sayfa **tam HTML** olabilir (`<!DOCTYPE html> ... </html>`), iframe içinde kendi başına çalışır.
- İçeride ayrı header/footer yapma — üstteki panel ve alttaki footer ana sayfadan geliyor.
- Arka plan `#F7F4EF` (tema arka plan) olsun ki geçiş göze batmasın.
- Tailwind kullanacaksan CDN + `tema` renk config'ini `index.html`'den kopyala.
- iframe'den çıkınca sayfa DOM'dan silinir → timer/listener'lar otomatik temizlenir.

## Ana sayfa davranışları

- **Yapılacaklar:** Tik atılan görev `tamamlanmaTarihi` ile işaretlenir; ertesi gün (yerel gece yarısından sonra) otomatik silinir. Sayfa açılışında, 1 dakikalık kontrolde ve sekmeye dönünce temizlenir. Tik geri kaldırılırsa silme iptal olur.
- **Bildirimler (sağ üst):** Önümüzdeki 1 ay içindeki etkinlikler + SKT'si 1 aydan az kalan veya süresi geçmiş ilaçlar, **"Etkinlikler" ve "İlaçlar" başlıkları altında gruplu** gösterilir. Öğeye tıklayınca ilgili sayfa açılır. Liste 5 dakikada bir, sayfa açılışında ve sekmeye dönünce yenilenir.
- **Silme onayı:** Tüm silme işlemleri `onayIste()` ile onay ister.
- **Hava Durumu:** Nöbet Listesi kartının üstünde, ana sayfaya kalple seçilen **tek** yerin bugünkü tahmini gösterilir. Karta dokununca tam ekran **Hava Durumu** sayfası açılır; oradan şehir aranıp eklenir, kalp konur, silinir.

## Hava Durumu

- Ana sayfa kartında **sadece kalpli (favori) yer** görünür; ikon, durum, anlık sıcaklık ve en düşük/en yüksek yazar. Kalp yoksa "Ana sayfada görmek için bir şehre kalp koy" uyarısı çıkar.
- Tam ekranda her yerin sağ üstünde **kalp** ve **çöp kutusu** var. Kalp aynı anda yalnızca **tek** yerde durabilir: bir şehre kalp koyunca diğerinden kalkar, aynı kalbe tekrar basınca favori boşalır. Favori şehir listede en üste geçer.
- Yeni şehir eklenirken hiç favori yoksa otomatik olarak ana sayfaya alınır; favori şehir silinirse sıradaki şehir ana sayfaya geçer.
- Tam ekranda her yer için detay: hissedilen, yağış %, nem, rüzgar ve yarının özeti.
- Arama kutusuna şehir adı yazılır; sonuçlar Open-Meteo geocoding ile bulunur, dokununca kaydedilir. Aynı isimde yer varsa tekrar eklenmez.
- Silme `onayIste()` ile onay ister.
- Tahminler **Open-Meteo**'dan alınır: ücretsiz, **API anahtarı gerekmez**, CORS açık. 10 dakikada bir ve sekmeye dönünce yenilenir.
- Kayıtlar Firebase `/HavaYerleri/{id}` altında `{ ad, enlem, boylam, bolge, ulke, favori }` olarak tutulur.

## Telefon Bildirimleri (push)

Site kapalıyken de telefona bildirim gider. Üç parça:

1. **`sw.js` + `manifest.json`** (bu projede): tarayıcı bildirimi gösterir. iOS'ta push sadece **ana ekrana eklenmiş** uygulamada çalışır ve izin **dokunmayla** istenir.
2. **`index.html` → bildirim paneli**: en altta "Telefona bildirim gönder" düğmesi. İzin verilince abonelik Firebase `/PushAbonelikleri/{cihazId}` altına `{ endpoint, keys{p256dh,auth}, cihaz }` olarak yazılır. Kapatmak istersen düğmeye tekrar dokun (onay ister).
3. **`bildirim/worker.js` → Cloudflare Worker**: `*/15 * * * *` cron ile çalışır, `/IlacTakip`'i okur, push gönderir. Kurulum: `bildirim/KURULUM.md`.

Kurallar:

- **İlaç SKT:** 30 gün kala, 7, 3, 1, günü ve süresi geçince **birer kez**.
- **Sessiz saat:** 00:00–08:59 arası gönderim yok; birikenler 09:00'daki ilk turda **tek özet** olarak gider.
- 1 bildirim varsa tek tek, birden fazlaysa tek özet gider.
- Aynı eşik tekrar gönderilmez: `/BildirimGecmisi/ilac/{ilaçId}__{SKT}__{eşik}` altına not düşülür.
- Ölmüş abonelik (404/410) otomatik silinir.
- `VAPID_JWK` gizli anahtarı **proje dışında**: `C:\Users\musta\aile-paneli-ozel\vapid-anahtar.txt` → Cloudflare'de secret olarak durur, repoya girmez.
- Yeni kural (etkinlik, nöbet vb.) eklemek `worker.js` içinde tek fonksiyon + tek satır.

## Tema renkleri

| Anahtar | Renk |
|---|---|
| arkaPlan | `#F7F4EF` |
| kart | `#FCFBFA` |
| kenar | `#EAE5DE` |
| menu | `#8A9A86` |
| menuKoyu | `#73836F` |
| takvimBej | `#EFECE6` |
| takvimYesil | `#D8E2DC` |
| kiremit | `#C86D51` |
| bildirim | `#FDF6E2` |
| yazi | `#4A3B32` |
| yaziAcik | `#8C7A6B` |

## Firebase

- Görevler / yemekler: `https://aile-paneli-1959-default-rtdb.europe-west1.firebasedatabase.app`
- Nöbet listesi: `https://dagci-ailesi-default-rtdb.firebaseio.com`
- Hava durumu yerleri: `https://dagci-ailesi-default-rtdb.firebaseio.com/HavaYerleri`

Alt sayfalar da bu adresleri kullanabilir.

