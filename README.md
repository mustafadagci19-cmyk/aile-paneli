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
│  ├─ worker.js        <- her dakika cron + MiniÇiz anlık push (gizli anahtar YOK)
│  └─ KURULUM.md       <- adım adım kurulum
└─ pages\              <- uygulama sayfaları (ayrı ayrı)
   ├─ ecza.html
   ├─ alisveris.html
   ├─ alparslan.html
   ├─ klinik.html
   ├─ sinema.html
   ├─ etkinlikler.html
   ├─ miniciz.html
   ├─ ayarlar.html      <- bildirim aç/kapat + saat/dakika ayarları (kişiye özel)
   ├─ nobettakip.html
   └─ televizyon.html   <- eski bağlantılar için /tv/ yönlendirmesi
```

> 📺 **Televizyon:** TV uygulaması artık **ayrı domain değil**, bu projenin içinde `/tv/` altında çalışıyor. Paneldeki TV kartı `tv/` sayfasını açar; eski `pages/televizyon.html` bağlantıları da aynı domain içinde `/tv/`'ye yönlenir. `/api/*` uçları kökteki `server.js` + `api/[...path].js` üzerinden sunulur. Kanal listesi Firebase `TVKanallari` düğümünde tutulur.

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
- `#miniciz?paylasim=1` → MiniÇiz'i eşinden gelen çizimle açar (bildirimden gelince).

## MiniÇiz — çizim gönderme

- Sol menüden **MiniÇiz** açılır. Kalem/Silgi/Geri/İleri/Temizle/**Gönder** araçları vardır.
- Çizim önce kendi tarayıcısında `localStorage`'a kaydedilir; sayfadan çıkıp geri gelince durur.
- **Gönder**:
  1. Çizimi Firebase'de **tek** yuvaya yazar: `/MiniCiz` → `{ gonderen, cizim, zaman }`.
  2. Cloudflare Worker'daki `/miniciz` endpoint'ini çağırır.
  3. Worker, gönderen cihaz **dışındaki** aboneliklere anlık Web Push atar.
  4. İkinci gönderim aynı yuvanın üzerine yazar → önceki çizim silinmiş olur.
- Resim push mesajının içinde **gitmez** (push sınırı küçüktür). Bildirimde sadece "MiniÇiz aç" bilgisi vardır; MiniÇiz açılınca çizimi Firebase'den okur.
- Aynı bildirim etiketi (`miniciz-paylasim`) kullanılır: yeni gönderim telefondaki eski bildirimin yerine geçer.
- Bildirime dokununca `#miniciz?paylasim=1` açılır, gelen çizim salt okunur olarak gösterilir ve "Eşinin gönderdiği" etiketi konur.
- **Kendi çizimim** düğmesi senin yerel taslağına döner; gelen çizim senin çizimine karışmaz.
- İlk gönderimde Worker adresi sorulur (sağ üstteki dişliyle değiştirilebilir). Adres `miniciz:worker:v1` anahtarıyla tarayıcıda saklanır.
- Anlık MiniÇiz push'ı **00:00–09:00 sessiz saat kuralından etkilenmez**; kullanıcı gönder diye bastığı için hemen gider.

## Alt sayfa (pages/*.html) kuralları

- Sayfa **tam HTML** olabilir (`<!DOCTYPE html> ... </html>`), iframe içinde kendi başına çalışır.
- İçeride ayrı header/footer yapma — üstteki panel ve alttaki footer ana sayfadan geliyor.
- Arka plan `#F7F4EF` (tema arka plan) olsun ki geçiş göze batmasın.
- Tailwind kullanacaksan CDN + `tema` renk config'ini `index.html`'den kopyala.
- iframe'den çıkınca sayfa DOM'dan silinir → timer/listener'lar otomatik temizlenir.

## Etkinlik kategorileri

Tek yerde tanımlı: `pages/etkinlikler.html`

- `#e-tur` select (5 seçenek) → hangi kategori seçilebiliyor
- `turRenkleri` haritası → etiketin rengi
- Bilinmeyen/eski bir `tur` değeri gelirse otomatik **Genel** rengine düşer (veri bozulmaz)

| Kategori | Renk | Ton |
|---|---|---|
| Genel | `#8A9A86` | adaçayı |
| Yıl Dönümü | `#C86D51` | kiremit |
| Doğum Günü | `#AE5567` | gül kurusu |
| Ödeme | `#8A6C31` | hardal |
| Diğer | `#7D6A5C` | sıcak kahve-gri |

- Yeni kategori eklemek: select'e bir `<option>` + `turRenkleri`'ne bir satır. Renk sınıflarını **gövdedeki gizli `<span>`** içine de ekle (Tailwind JIT ilk çizimde üretsin).
- Etkinlik formunda **kişi alanı yok** (kaldırıldı). Alan sırası: **Etkinlik adı → Not → Kategori → Tarih + Saat → Hatırlat → Yinele**.
- **Hatırlat:** **1 hafta önce / 3 gün önce / 1 gün önce** çoklu seçilebilir. Seçim yapılmasa bile etkinlik **o gün** mutlaka hatırlatılır. Kayıtta `hatirlatici: [7,3,1]` olarak saklanır; eski kayıtlarda alan yoksa sadece o gün hatırlatılır.
- Saat kutusu her açılışta **09:00** gelir, istenirse değiştirilir.

## Etkinlik tekrarı

Veri modeli: `tekrar: { birim: 'gun' | 'hafta' | 'ay' | 'yil', deger: 1..120 }` + isteğe bağlı `bitisTarihi: 'YYYY-MM-DD'` (arayüzde "Geçerlilik").

- Eski kayıtlar hâlâ `yilTekrar: true` ile okunur (yıllık tekrar sayılır).
- Yıllık tekrarda `yilTekrar` uyumluluk için yine yazılır; asıl bilgi `tekrar` alanında.
- Formdaki **Yinele** seçenekleri: **Tek sefer · Her gün · Her hafta · Her ay · Her yıl · Özel aralık**.
- **Özel aralık:** "Her [6] [ay] bir" → 1–120 gün/hafta/ay/yıl. 6 aylık, 15 yıllık gibi taksitler buradan girilir.
- **Geçerlilik:** tekrarlayan kayıtlarda görünür. `Süresiz` · `Süreli` ("[6] [ay] boyunca geçerli") · `Belirli tarihe kadar` (tarih seç).
- Kaydederken geçerlilik tarihi **başlangıç tarihine süre eklenerek** hesaplanır ve `bitisTarihi` olarak saklanır. Örn. 1 Aralık 2026 + 2 yıl = 1 Aralık 2028.
- Geçerlilik bittiğinde (ya da sıradaki tekrar geçerliliği aşıyorsa) kayıt **"Tamamlandı"** rozetiyle **Geçmiş**'e taşınır, bildirim üretmez.
- Tarih hesabı **orijinal güne sabitlenir** (mutlak ay indeksi): 31 Ocak + 1 ay = 28 Şubat, sonraki ay yine 31'i değil, hep ayın son günü. Tek istisna 29 Şubat → 1 Mart.
- Gün/hafta tekrarı sabit gün adımıyla ilerler.
- Etiketler: "Her 6 ay", "Her 15 ay", yıllıkta "Her yıl · N. yıl" (kategori Doğum Günü ise "N. yaş"). Geçerliliği olan serilerde alt satırda "· geçerlilik 1 Mayıs 2027" görünür.
- Süresiz tekrarlayan etkinlik asla "Geçmiş"e düşmez; bir sonraki tarih hesaplanır.
- Aynı mantık ana sayfadaki bildirim panelinde de var (`bildirimSonrakiTarih`, `bildirimAyTarih`, `bildirimBitisTarihi`).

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
2. **`Ayarlar → Bildirimler`**: en üstteki "Telefon Bildirimleri" anahtarıyla izin istenir. İzin verilince abonelik Firebase `/PushAbonelikleri/{cihazId}` altına `{ endpoint, keys{p256dh,auth}, cihaz, profil }` olarak yazılır. Profil (Mustafa / Simay) Ayarlar'ın sağ üstündeki isme dokunularak değiştirilir.
3. **`bildirim/worker.js` → Cloudflare Worker**: `* * * * *` cron ile **her dakika** çalışır; `/IlacTakip`, `/Etkinlikler`, `/HavaYerleri` ve `/Ayarlar` okur, push gönderir. Kurulum: `bildirim/KURULUM.md`.

Bildirim takvimi (TR saati, saatler **dakika dahil** Ayarlar'dan okunur):

| Varsayılan | Ne | Kural | Mükerrer anahtarı |
|---|---|---|---|
| 09:00 | Hava durumu | Ana sayfada kalpli şehir, günde 1 | `/BildirimGecmisi/hava/{profil}__{saat}__{YYYY-MM-DD}` |
| 10:00 | İlaç | SKT'ye **1 hafta** kala **1 kez** (7 günden az kaldıysa ilk turda) | `.../ilac/{profil}__{saat}__{id}__{SKT}__7gun` |
| 10:00 | Etkinlik | Formda seçili günler (1 hafta / 3 gün / 1 gün önce) + **o gün**; her etkinlik ayrı bildirim | `.../etkinlik/{profil}__{saat}__{id}__{tarih}__hat{0\|1\|3\|7}` |

Kurallar:

- Ayarlar Firebase'de iki yerde durur: **genel** `/Ayarlar` ve **kişiye özel** `/Ayarlar/Profiller/{mustafa|simay}`. Worker önce kişiyi, yoksa geneli okur; hiçbiri yoksa `HAVA_SAAT` / `BILDIRIM_SAAT` env değerleri (9 / 10) yedek olarak kullanılır. Saatler `"HH:MM"` biçimindedir (`09:00`, `10:15`...).
- Ayarlar kaydedilirken genel ayarlar `PATCH` ile, kişiye özel ayarlar `PUT` ile yazılır; böylece `/Ayarlar/Profiller` düğümü silinmez.
- Cihazın profili abonelik kaydında tutulur; aynı profildeki cihazlar aynı saatte bildirim alır. Geçmiş anahtarları profil + saat içerdiği için Mustafa ve Simay aynı bildirimi birbirini engellemeden alabilir.
- Etkinlik tarihi ana sayfayla **aynı** sabitlenmiş ay matematiğiyle hesaplanır (`sonrakiTarih`), `bitisTarihi` geçmişse bildirim üretilmez. Hatırlatma günleri `hatirlatici` alanından okunur; o gün (0) her etkinliğe eklenir.
- Saat kapısı: her bildirim kendi ayarlı saatinden sonraki **1 saatlik** pencerede denenir; geçmiş kaydı varsa tekrar gönderilmez. Cron her dakika çalıştığı için dakika hassasiyeti vardır.
- **Sessiz saat:** 00:00–09:00 arası gönderim yok (MiniÇiz anlıktır, buna takılmaz).
- Hava ve ilaç birden fazlaysa **tek özet** gider; **etkinlikler her zaman ayrı ayrı** bildirilir. `ozetBildirim` / `tekSefer` kapatılırsa ilaçlar da ayrı ayrı gider.
- Etkinlik bildirimine dokununca uygulama doğrudan **Etkinlikler** ekranını (`/#etkinlikler`) açar.
- Ölmüş abonelik (404/410) otomatik silinir; hiçbir cihaza gitmeyen bildirim geçmişe yazılmaz (sonraki turda tekrar denenir).
- `VAPID_JWK` gizli anahtarı **proje dışında**: `C:\Users\musta\aile-paneli-ozel\vapid-anahtar.txt` → Cloudflare'de secret olarak durur, repoya girmez.
- Teşhis: `GET /` kuralları gösterir, `GET /bekleyen?token=...&saat=10` **göndermeden** listeyi gösterir.
- Yeni kural eklemek: `worker.js` içinde bir fonksiyon + `bildirimleriHazirla()` içine bir `mesajaCevir(...)` satırı.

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

