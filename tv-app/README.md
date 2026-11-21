# 📺 TV

Mobil uyumlu, kişisel web TV izleme uygulaması. Sen ve eşin için — iki kişilik, basit, tek komutla çalışır.

- **Ön yüz:** sade HTML/CSS/JS (derleme adımı yok)
- **Oynatıcı:** [hls.js](https://github.com/video-dev/hls.js) (Safari/iOS'ta yerleşik HLS)
- **Sunucu:** Express — statik dosyalar + CORS/karışık içerik için **yayın proxy'si**
- **Kanal listesi Firebase Realtime Database**'de tutulur: `https://dagci-ailesi-default-rtdb.firebaseio.com/TVKanallari`. İki cihaz aynı listeyi görür.
- **Tek giriş alanından** hem tek kanal (`.m3u8`) hem liste (`.m3u`) ekleyebilirsin; yayın önce test edilir. Tek kanalda **Ekle**'ye bastıktan sonra kanal adı sorulur, istersen logo adresi de girersin.
- Mobil ekranda kanallar **yan yana 3'lü** grid ile gösterilir; tema **açık renklidir**.
- Kanallar Türkçe **A–Z** sıralanır (Ç/Ğ/İ/Ö/Ş/Ü doğru yerde, sayılar 1, 2, 10 şeklinde).
- Favoriler **♥** ile işaretlenir ve **sadece bu cihazda** (localStorage) saklanır; test sonuçları da tarayıcıda tutulur.

## Kurulum

```powershell
npm.cmd install
```

> Not: Bu makinede PowerShell script'i kapalı olduğu için `npm` yerine **`npm.cmd`** kullan.

## Çalıştırma

```powershell
npm.cmd start
```

Sonra tarayıcıda: **http://localhost:3000**

Geliştirme sırasında (dosya değişince otomatik yeniden başlar):

```powershell
npm.cmd run dev
```

## 📱 Telefondan izleme

Sunucu `0.0.0.0` üzerinde dinler, yani aynı Wi-Fi'daki telefondan açabilirsin:

1. Bilgisayarın yerel IP'sini öğren:
   ```powershell
   ipconfig
   ```
   (ya da: `Get-NetIPAddress -AddressFamily IPv4`)
2. Telefonun tarayıcısına `http://<IP>:3000` yaz. Örnek: `http://192.168.1.20:3000`
3. iPhone/Android'de **"Ana ekrana ekle"** yaparsan tam ekran uygulama gibi açılır (PWA).

Windows Güvenlik Duvarı ilk çalıştırmada sorabilir — **özel ağ** için izin ver.

## ➕ Kanal / liste ekleme

Üstteki **＋** butonuna bas. Açılan panelde yayın/listeyi yapıştıracağın alan ve isteğe bağlı **logo adresi** kutusu var; ne yapıştırdığına göre uygulama kendisi karar verir:

| Yapıştırdığın şey | Ne olur |
| --- | --- |
| `https://ornek.com/yayin.m3u8` | **Tek kanal** olarak eklenir (yayın önce test edilir) |
| `https://ornek.com/liste.m3u` | **Liste** indirilir, kanallar Firebase'e eklenir |
| `#EXTINF:-1,Kanal Adı` + altındaki adres | Liste olarak okunur, verilen ad kullanılır |
| Uzantısız bir adres | Önce liste olarak denenir, olmazsa tek yayın olarak test edilir |

**Tek kanal eklerken** önce yayın test edilir, sonra sana **"Kanal adı:"** sorusu çıkar. Otomatik önerilen adı düzenleyebilirsin; **İptal** dersen kanal eklenmez. Logonun da direkt görsel adresini (`https://.../logo.png`) verirsen kartta o görsel görünür; boş bırakırsan yazıtabanlı etiket kullanılır.

Liste eklerken `#EXTINF` satırındaki ad kullanılır; o yoksa adresden üretilir. Ayrı bir "kanal adı" kutusu yok; panelde **Ekle**, **Sıfırla** ve **Tüm kanalları test et** var.

Eklenen kanallar diğerleri gibi kalbe basıp favorilere alınabilir ve test edilebilir. Ad/logo değişikliği **player açıkken** üstteki `✎` butonundan, silme ise yine player içindeki `🗑` butonundan yapılır (aşağıya bak). Kartların üstünde sadece `♥` kalır. `Sıfırla` düğmesi listeyi varsayılan 38 kanala döndürür (onay ister).

> Her kanalın kartında test sonucu rozeti çıkar: **✓** çalışıyor, **✕** açılmıyor. Fareyle üzerine gelince nedenini gösterir.

## 🗑 Kanal silme

Kanalı açıp **player üst çubuğundaki 🗑** butonuna basarak silebilirsin:

- Silmeden önce **onay penceresi** çıkar ("X kanalı silinsin mi?").
- Kartlarda silme butonu yoktur; ana liste sadece kanal ve `♥` favori simgesini gösterir.
- Silinen kanal **Firebase'deki paylaşılan listeden kalıcı olarak silinir**; iki cihazda da kaybolur. **Geri yükleme düğmesi yoktur.**
- `data/channels.json` değişmez; "Sıfırla" dersen liste varsayılan kanallara döner.
- Kategoriler kaldırıldığı için kanallar tek liste halinde gösterilir; arama kutusuyla filtreleyebilirsin.

## ❤️ Favoriler ve logo

- Karttaki **♥** simgesine basarak kanalı favorilere ekleyip çıkarabilirsin. Favoriler **sadece o cihazda** saklanır (Firebase'e gönderilmez); cihazı değiştirirsen yeniden işaretlemen gerekir.
- Oynatıcıdaki **♥** butonu da aynı işi yapar; üstteki **♥ Favoriler** listesi sadece işaretlediğin kanalları gösterir.
- Yeni kanal eklerken paneldeki **"Logo adresi (isteğe bağlı)"** kutusuna doğrudan görsel linki gir.
- Mevcut bir kanalın adını veya logosunu değiştirmek için kanalı açıp **player üst çubuğundaki ✎** butonuna bas. Kanal adını ve logo adresini düzenleyebilirsin. Logo adresini boş bırakırsan yazıtabanlı etikete döner. Değişiklik Firebase'deki paylaşılan listeye yazılır, iki cihazda da görünür. Kartların üstünde düzenleme butonu yok, böylece liste kalabalıklaşmaz.
- Görsel yüklenemezse kart otomatik olarak kanal adının ilk harflerini gösterir, boş kalmaz.

## ❓ "Neden açılmıyor?" — teşhis

Bir kanal açılmadığında oynatıcıdaki **?** butonuna bas. Uygulama yayını **segment seviyesine kadar** test eder ve net bir neden söyler:

| Neden | Anlamı |
| ----- | ------ |
| `DNS` | Alan adı çözülemedi — adres yanlış veya alan adı kapanmış |
| `TLS engeli` | Sunucu el sıkışmayı reddediyor — adres bayat ya da engelli |
| `erişim reddi (403)` | Üyelik/token veya Referer gerekiyor |
| `bulunamadı (404)` | Yayın kaldırılmış, adres bayat |
| `HLS değil` | Adres bir m3u8 değil (HTML/sayfa dönüyor) |
| `segment hatası` | Playlist var ama parça indirilemiyor |

**Tüm kanalları test et** (panelde) ise listeyi toplu test eder ve kartlara ✓/✕ rozetlerini basar.

### Açılmama sorunlarını en aza indirme

Oynatıcı, bir yayın açılmadığında **kendiliğinden** bir dizi önlem alır:

1. **Otomatik yeniden deneme:** Ölümcül ağ/görüntü hatalarında yayın en fazla **3 kez** taze HLS oturumuyla yeniden açılır (hls.js'in kendi iç retriesine ek olarak).
2. **Token yenileme:** `resolve` ile tanımlı kanallarda (örn. NOW) her denemede `/api/resolve` çağrılır ve süresi dolmuş token yerine **güncel m3u8 adresi** alınır.
3. **Yedek adres:** Kanal kaydında `urls: [...]` dizisi verilmişse başarısız adresin yerine sıradaki adres denenir.
4. **Hata durumu:** Tüm denemeler tükenirse kanal "çalışmıyor" olarak işaretlenir ve nedeni **?** penceresinde gösterilir.
5. **Çalışmayanları gizle:** Paneldeki **"Çalışmayanları gizle"** kutusu açık olduğunda (varsayılan açık), testte veya oynatmada başarısız olan kanallar listede görünmez — böylece tıklayıp açılmayan kanal kalmaz. Kutuyu kapatırsan hepsi yeniden görünür. Bu ayar bu cihazda saklanır.

> Gerçekten yasal ücretsiz yayını olmayan (üyelik/abonelik gerektiren) kanallar için yapılacak bir şey yoktur; bu tür kanallar zaten varsayılan listede bulunmaz.

### TRT ve benzeri kanallar hakkında

TRT'nin eski adresleri (`tv-trt1.live.trt.com.tr` gibi) artık **ölü** — sunucu TLS el sıkışmasını reddediyor. Güncel adresler `*.medya.trt.com.tr` üzerinde ve varsayılan listede güncellenmiştir. Kendi listende çalışmayan kanallar için **?** ile nedeni kontrol et; adres bayatsa kanalın güncel m3u8'ini bulup listeyi yenile.

## Kanal ekleme / değiştirme (varsayılan liste)

Varsayılan kanallar `data/channels.json` içinde. Sunucuyu yeniden başlatmana gerek yok, sayfayı yenile yeter.

```json
{
  "id": "benzersiz-isim",
  "name": "Görünen Ad",
  "logo": "KISA",
  "color": "#3b82f6",
  "verified": true,
  "url": "https://ornek.com/yayin.m3u8"
}
```

| Alan       | Açıklama                                                        |
| ---------- | --------------------------------------------------------------- |
| `id`       | Benzersiz olmalı (favoriler buna göre saklanır)                  |
| `name`     | Ekranda görünen ad                                               |
| `logo`     | Kart üzerindeki kısa etiket (2-4 karakter)                       |
| `logoUrl`  | *(isteğe bağlı)* Gerçek logo görselinin adresi; varsa `logo` yerine gösterilir |
| `color`    | Kartın arka plan rengi (hex)                                     |
| `verified` | `false` ise kartta ⚠ çıkar (kaynak doğrulanamadı demek)          |
| `url`      | Yayın adresi — `.m3u8` (HLS) olmalı. `resolve` kullanılıyorsa atlanabilir |
| `urls`     | *(isteğe bağlı)* Yedek yayın adresleri dizisi; biri açılmazsa sıradaki denenir |
| `resolve`  | *(isteğe bağlı)* Yayın adresi bir web sayfasından çözülür — token'li/JS oynatıcılar için (aşağıya bak) |
| `youtube`  | *(isteğe bağlı)* Yayıncının resmî YouTube canlı yayın video ID'si (aşağıya bak) |
| `headers`  | *(isteğe bağlı)* Yayına gönderilecek ek başlıklar (aşağıya bak)   |

### `headers` — erişim engelini aşmak

Bazı yayınlar yalnızca kendi sitesinden gelen isteklere izin verir. Kanal kaydına şu başlıkları ekleyebilirsin:

```json
{
  "id": "ornek",
  "name": "Örnek",
  "url": "https://ornek.com/yayin.m3u8",
  "headers": {
    "Referer": "https://ornek.com/",
    "Origin": "https://ornek.com",
    "User-Agent": "Mozilla/5.0 ..."
  }
}
```

İzin verilen başlıklar: `Referer`, `Origin`, `User-Agent`, `Cookie`, `Authorization`. Bunlar proxy üzerinden yayın sunucusuna taşınır. **Ayrıca** proxy, `401/403` yanıtı aldığında otomatik olarak yayının kendi adresini `Referer`/`Origin` yapıp bir kez daha dener.

> `.m3u8` linkini nereden bulursun: kanalın kendi web/mobil uygulamasının ağ trafiğinden (tarayıcı Geliştirici Araçları → Network → `m3u8` ara). Yasal kullanım senin sorumluluğunda.

### `resolve` — sayfadan yayın çözme (token'li oynatıcılar)

Bazı kanalların m3u8 adresi sayfada **token ile** üretilir ve token süresi dolar (örn. NOW). Bu tür kanallarda adresi sabit yazmak yerine kanalın canlı yayın sayfasını verirsin; sunucu sayfayı çeker, içindeki ilk `.m3u8` adresini bulur ve proxy'ler. Token her açılışta yenilenir.

```json
{
  "id": "nowtv",
  "name": "NOW",
  "resolve": "https://www.nowtv.com.tr/canli-yayin"
}
```

- `resolve` verilirse `url` gerekmez; oynatıcı ve teşhis (**?**) bu yolu kullanır.
- Sunucuda `/api/proxy?page=<sayfa>`, `/api/probe?page=<sayfa>` ve `/api/resolve?page=<sayfa>` uçları bu işi yapar.
- Aynı sayfa HTML içinde birden fazla m3u8 varsa **ilk** bulunan kullanılır.
- Oynatma sırasında bağlantı koparsa `/api/resolve` ile token **yeniden çözülür**, böylece süresi dolmuş adres nedeniyle kanal kapanmaz.

### `youtube` — resmî YouTube canlı yayını

Bazı kanalların web sitesinde HLS yayını yoktur, yayıncı yalnızca **kendi resmî YouTube kanalından** 7/24 canlı yayın yapar (örn. Haber Global, TV100). Bu kanallarda video ID'sini verirsin; oynatıcı gömülü (`iframe`) YouTube oynatıcısını açar:

```json
{
  "id": "haberglobal",
  "name": "Haber Global",
  "youtube": "EqoCJ8BPxtE"
}
```

- `youtube` verilirse `url`/`resolve` gerekmez; proxy kullanılmaz (YouTube kendi oynatıcısını sunar).
- YouTube kalite seçimi kendi oynatıcısındadır; üstteki **kalite** kutusu gizlenir.
- `npm.cmd run check` bu kanalları YouTube oEmbed API ile doğrular.

## ☁️ Firebase kanal listesi

Kanallar artık tarayıcıda değil, Firebase Realtime Database'de saklanır:

```
https://dagci-ailesi-default-rtdb.firebaseio.com/TVKanallari.json
```

- Düğüm yapısı: `TVKanallari/{kanal-id} = { id, name, url, … }` — yani kanallar **doğrudan bu adresin altında**, ID'leriyle saklanır.
- Sayfa her açılışta listeyi buradan okur; bir kanal eklenir/silinir ya da liste yüklenirse değişiklik anında buraya yazılır. Böylece iki cihaz aynı listeyi görür.
- Firebase'e erişilemezse uygulama `data/channels.json` içindeki varsayılan listeye düşer ve panelde uyarı gösterir.
- İlk kurulumda (düğüm boşsa) 38 varsayılan kanal otomatik olarak Firebase'e yüklenir. Eski cihazlarda `evtv.custom` içinde kalan kanallar da bu sırada taşınır.
- Mevcut `AlisverisListesi`, `Etkinlikler` vb. düğümlere **dokunulmaz**; sadece `TVKanallari` kullanılır.

> Firebase güvenlik kuralları bu adrese okuma/yazma izni vermelidir. Aksi halde uygulama yerel varsayılan listeyle çalışır.

## Yayın proxy'si nasıl çalışır

Tarayıcı çoğu yayın sunucusuna **CORS** yüzünden doğrudan bağlanamaz. Bu yüzden:

```
Tarayıcı → /api/proxy?url=<yayın-url> → Sunucu → Yayın sunucusu
```

Proxy, m3u8 içindeki **tüm alt adresleri** (segmentler, alt playlistler, `#EXT-X-KEY` anahtarları, `#EXT-X-MAP` başlangıç dosyaları) da kendi üzerinden geçirir. Yani karmaşık/şifreli yayınlar da çalışır. Kanal başına `headers` de proxy üzerinden taşınır.

### Sunucu uçları (API)

| Uç | Ne yapar |
| -- | -------- |
| `GET /api/proxy?url=…[&h=…]` | Yayını (ve alt adreslerini) proxy'ler; `h` başlıkları taşır |
| `GET /api/proxy?page=…[&h=…]` | Sayfadan m3u8 çözüp proxy'ler (token'li oynatıcılar) |
| `GET /api/resolve?page=…` | Sayfadan güncel m3u8 adresini döner (token yenileme, JSON) |
| `GET /api/probe?url=…[&h=…]` | Tek yayını test eder, net neden döner (JSON) |
| `GET /api/probe?page=…[&h=…]` | Sayfadan çözülen yayını test eder (JSON) |
| `POST /api/probe-batch` | `{ items: [{id,url,headers}] }` — toplu test |
| `GET`/`POST /api/playlist` | m3u listesini indirip ayrıştırır (`url` ya da `content`) |

## Kanal listesini doğrulama (komut satırı)

Bir kaynağın gerçekten oynadığını (segment seviyesine kadar) test etmek için:

```powershell
npm.cmd run check                       # data/channels.json
npm.cmd run check -- liste.m3u          # yerel m3u dosyası
npm.cmd run check -- https://site/list.m3u   # uzak m3u
npm.cmd run check -- liste.m3u TRT      # sadece adı "TRT" içerenler
```

`OK` = yayın çalışıyor, `FAIL` = kaynak erişilemiyor/bayat (nedeniyle birlikte).

## Dosya yapısı

```
tv-app/
├─ server.js               # Express + yayın proxy'si + API uçları
├─ lib/
│  ├─ m3u.mjs              # m3u/m3u8 ayrıştırıcı
│  └─ probe.mjs            # yayın sağlık kontrolü (segment seviyesine kadar)
├─ data/channels.json      # varsayılan kanal listesi (burayı düzenle)
├─ public/
│  ├─ index.html           # arayüz
│  ├─ app.js               # kanal listesi + oynatıcı + panel mantığı
│  ├─ styles.css           # mobil öncelikli stiller
│  ├─ manifest.webmanifest # PWA (ana ekrana ekle)
│  └─ icon.svg
└─ scripts/check.mjs       # komut satırı yayın doğrulama aracı
```

## ⚠️ Yasal not

Bu uygulama yalnızca bir **oynatıcıdır**, içerik barındırmaz. Varsayılan listedeki kanallar kamuya açık/ücretsiz test ve tanıtım yayınlarıdır. Telifli kanalları eklemek/dağıtmak Türkiye'de FSEK ve 5651 kapsamında sorumluluk doğurur. Kendi aboneliklerin veya lisanslı kaynaklar için kullan.
