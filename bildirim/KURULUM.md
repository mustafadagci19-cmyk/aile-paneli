# Telefon Bildirimleri — Adım Adım Kurulum

Bu rehber **hiç Cloudflare bilmeyen** biri için yazıldı. Her adımda "ne görmen gerekiyor" da yazıyor.

Toplam süre: ~10 dakika. **Kredi kartı gerekmez.**

---

## 0. Önce şunu bil

Sistem 3 parçadan oluşuyor:

| Parça | Nerede duruyor | Ne işe yarıyor |
|---|---|---|
| `sw.js` + `manifest.json` | Sitede (Vercel) | Bildirimi telefonda gösterir |
| `index.html` içindeki düğme | Sitede (Vercel) | Telefonu kaydeder ("abone" yapar) |
| `bildirim/worker.js` | **Cloudflare** | her dakika kontrol eder; Ayarlar'da yazılı saatte (varsayılan **09:00** hava, **10:00** ilaç + etkinlik) bildirim gönderir |

Cloudflare parçası **site kapalıyken** çalışan tek şey. Bir kere kuruyorsun, sonra unutuyorsun.

## Bildirim takvimi (ne, ne zaman gelir)

| Saat (TR) | Bildirim | Kural |
|---|---|---|
| **09:00** (varsayılan) | 🌤️ Hava durumu | Ana sayfada **kalpli** şehir için bugünün özeti. Günde 1 kez. |
| **10:00** (varsayılan) | 💊 İlaç | Son kullanma tarihine **1 hafta (7 gün)** kalınca **1 kez**. Ertesi gün tekrar gelmez. |
| **10:00** (varsayılan) | 📅 Etkinlik | Formda seçilen günler (1 hafta / 3 gün / 1 gün önce) + **o gün**, her etkinlik ayrı |

- Saatler **dakika dahil** ayarlanabilir (`09:15`, `10:30`...). Ayarlar sayfasından, kişiye özel kaydedilir.
- Aynı gün birden fazla ilaç varsa **tek özet** gelir; "Özet bildirim" kapatılırsa ayrı ayrı gelir. Etkinlikler her zaman ayrıdır.
- **00:00–09:00** arası hiçbir bildirim gelmez.
- Bildirimler sadece kendi saatinde denenir (09:00 / 10:00). O saatte telefon kapalıysa bildirim yine gelir (push sunucuda bekler; iOS 1 gün saklar).
- İlaç 7 günden az kaldıysa (örn. sonradan eklendiyse) ilk turda yine bildirim gelir, kaç gün kaldığı yazar.

---

## 1. Cloudflare hesabı aç

1. Tarayıcıda **https://dash.cloudflare.com/sign-up** adresini aç.
2. E-posta + şifre gir → **Sign up**.
3. E-postana gelen doğrulama linkine tıkla.
4. Cloudflare "bir site ekle" diye sorarsa **atla / skip** (site eklemene gerek yok, sadece Worker kullanacağız).

> ✅ Görmen gereken: Sol tarafta bir menü, üstte hesap adın. Kart bilgisi istenmez, "Free" plan varsayılan.

---

## 2. Worker oluştur

1. Sol menüde **Workers & Pages** yazan yere tıkla.
   (Yeni arayüzde **Compute (Workers)** başlığının altında olabilir.)
2. Sağ üstte **Create** (bazı ekranlarda **Create application**) → **Workers** sekmesi → **Start with Hello World!** → **Get started**.
3. **Name** kutusuna şunu yaz:
   ```
   aile-paneli-bildirim
   ```
   (küçük harf ve tire olmalı, boşluk olmaz)
4. Sağ altta **Deploy** → birkaç saniye bekle.

> ✅ Görmen gereken: "Your Worker has been deployed" / "Başarıyla yayınlandı" yazısı ve
> `https://aile-paneli-bildirim.SENIN-ALT-ALANIN.workers.dev` gibi bir adres.
> **Bu adresi bir yere not et**, testte lazım olacak.
>
> İlk Worker'ında "workers.dev alt alanı seç" derse: `musta` gibi bir şey yaz (bir kere seçilir, sonra değişmez).

---

## 3. Kodu yapıştır

1. Aynı sayfada sağ üstte **Edit code** düğmesine bas (bazı ekranlarda **Continue to project** → **Edit code**).
2. Açılan kod editöründe **Ctrl+A** (hepsini seç) → **Delete** (sil).
3. Bilgisayarında şu dosyayı Not Defteri ile aç:
   ```
   C:\Users\musta\aile-paneli\bildirim\worker.js
   ```
   **Ctrl+A** → **Ctrl+C** (tamamını kopyala).
4. Cloudflare editörüne yapıştır (**Ctrl+V**).
5. Sağ üstteki **Deploy** → onay penceresi çıkarsa **Deploy** / **Save and deploy**.

> ✅ Görmen gereken: "'aile-paneli-bildirim' deployed successfully".
>
> ❗ Kopyalarken dosyanın **tamamını** al. Yarım yapıştırırsan "SyntaxError" der.

---

## 4. Gizli anahtarları ekle (en önemli adım)

### 4a. Anahtarı panoya kopyala

PowerShell aç (Başlat → "powershell" yaz → Enter) ve şu **tek satırı** yapıştır, Enter:

```powershell
(Get-Content "C:\Users\musta\aile-paneli-ozel\vapid-anahtar.txt" | Where-Object { $_.TrimStart().StartsWith("{") }) | Set-Clipboard
```

Bu komut hiçbir şey yazdırmaz — anahtar sessizce panoya kopyalanır.
(İstersen kontrol için: `Get-Clipboard` yazıp bakabilirsin; `{"kty":"EC"...` ile başlar.)

### 4b. Cloudflare'e gir

1. Worker sayfasında üstteki sekmelerden **Settings** → sol tarafta **Variables and Secrets**.
2. **Add** (veya **+ Add variable**) düğmesine bas.
3. **Type** kısmını **Secret** yap (Text değil!).
4. **Variable name** kutusuna aynen şunu yaz:
   ```
   VAPID_JWK
   ```
5. **Value** kutusuna **Ctrl+V** (panodaki anahtar).
   → Uzun, tek satır, `{"kty":"EC",...` ile başlar. Boşluk/satır sonu ekleme.
6. **Save** / **Add variable**.

### 4c. İkinci anahtar (test şifresi)

Aynı ekranda tekrar **Add**:

- **Type:** Secret
- **Name:**
  ```
  TEST_TOKEN
  ```
- **Value:** kendi uyduracağın bir şifre, örn:
  ```
  aile-2026-gizli
  ```
  (bunu not et, test adresinde kullanacaksın)

### 4d. Yayınla

Sayfada **Save and deploy** / **Deploy** çıkarsa **bas**. Anahtarlar ancak yeni sürüm yayınlanınca aktif olur.

> ✅ Doğrulama: Worker adresini tarayıcıda aç (`https://aile-paneli-bildirim.SENIN-ALT-ALANIN.workers.dev`).
> Şöyle bir JSON görmelisin:
> ```json
> { "servis": "aile-paneli-bildirim", "durum": "çalışıyor", "saat": "14:30 (TR)", "mod": "aktif" }
> ```
> Eğer `"VAPID_JWK tanımlı değil"` gibi bir hata görürsen → 4a/4b'yi tekrar yap ve **Deploy** et.

---

## 5. Zamanlayıcı (cron)

1. **Settings** → **Trigger Events** → **Cron Triggers** → **Add cron trigger** (veya **Add**).
2. Kutuya aynen yaz:
   ```
   * * * * *
   ```
   (anlamı: her dakika — dakika hassasiyeti için)
3. **Add** / **Save**.

> ✅ Görmen gereken: Listede `* * * * *` satırı.
> ⏳ Cron değişikliği birkaç dakika gecikebilir, hemen çalışmazsa panik yapma. Eski 15 dakikalık trigger'ı silmeyi unutma.
>
> Not: Cloudflare saati UTC'dir. Kod içinde TR saatine (+3) çevriliyor, senin bir şey yapmana gerek yok.

---

## 5b. Ayarlar ve dakika desteği

Ayarlar sayfasındaki saatler `"HH:MM"` olarak saklanır (örn. `10:15`). İki yerde durur:

- **Genel:** `/Ayarlar` — `PATCH` ile yazılır, bütün kişiler için yedek ayardır.
- **Kişiye özel:** `/Ayarlar/Profiller/mustafa` ve `/Ayarlar/Profiller/simay` — `PUT` ile yazılır. Worker önce burayı okur.

Ayarlar'ın sağ üstündeki isme (👤 Mustafa / ❤️ Simay) dokununca profil değişir; o kişinin ayarları ekrana gelir ve kaydedilen ayarlar o kişiye yazılır. Cihazın profili ayrıca `/PushAbonelikleri/{cihazId}` içinde `profil` alanı olarak tutulur.

Firebase'de hiç ayar yoksa Worker eski yedek değerleri kullanır: `HAVA_SAAT=9`, `BILDIRIM_SAAT=10`. Saat kapısı artık "o saatten sonraki 1 saat" olduğu için cron **her dakika** çalışmalı.

---

## 6. Siteyi Vercel'e yükle (yeni dosyalar)

Telefonda düğmenin görünmesi için sitenin **yeni hali** yayında olmalı. Proje klasöründe şu 3 dosya yeni/değişti:

```
index.html      (değişti — bildirim düğmesi + MiniÇiz yönlendirmesi)
manifest.json   (yeni)
sw.js           (yeni)
pages/miniciz.html (yeni — çizim + Gönder düğmesi)
```

GitHub'da reponu aç → **Add file** → **Upload files** → bu 3 dosyayı sürükle-bırak → **Commit changes**.
Vercel otomatik yayınlar (1-2 dakika). Otomatik yayınlamazsa Vercel panelinde **Redeploy**.

> `bildirim/` klasörünü yüklemek **zorunlu değil** (sadece kaynak kodu, gizli anahtar içermez).
>
> Sadece bildirim kuralları değiştiyse (sitede görsel değişiklik yoksa) siteye dosya atmana gerek yok:
> Cloudflare'de **worker.js**'i güncelle (3. adım) → **Deploy**. Yeni kurallar anında geçerli olur.
>
> ✅ Doğrulama: sitede `https://SENIN-SITE.vercel.app/manifest.json` aç → JSON görünmeli.

---

## 7. Telefonu kaydet (bir kere)

> Bu adım **Vercel adresinde** yapılır, `localhost`'ta olmaz.

**iPhone:**
1. Safari'de siteyi aç.
2. Alttaki **Paylaş** (kutu + yukarı ok) → **Ana Ekrana Ekle** → **Ekle**.
   (iOS 26'da "Open as Web App" açık kalsın.)
3. **Ana ekrandaki simgeden** aç (Safari sekmesinden değil!). Farkı: üstte tarayıcı çubuğu olmaz.
4. Soldaki menüden **Ayarlar** → **Bildirimler** sekmesini aç.
5. En üstteki **Telefon Bildirimleri** anahtarını aç.
6. iPhone "Bildirimlere izin ver?" diye sorar → **İzin Ver**.

**Android / masaüstü Chrome:** aynı anahtar, direkt izin sorar. (Ana ekrana eklemek şart değil.)

> ✅ Görmen gereken: anahtar açık kalır, yanında **"Telefona bildirimler açık"** yazar. Kapatmak için aynı anahtarı çevir.

---

## 8. Test bildirimi

Tarayıcıda aç:

```
https://aile-paneli-bildirim.SENIN-ALT-ALANIN.workers.dev/test?token=TEST_TOKEN
```

(`TEST_TOKEN` yerine 4c'de yazdığın şifreyi koy.)

> ✅ Telefonuna **"🔔 Test bildirimi"** gelmeli.
> Cevap olarak `{"saat":"...","sonuclar":[{"cihaz":"cihaz-...","basarili":true,"durum":201}]}` görürsün.
>
> `{"hata":"Kayıtlı cihaz yok"}` → 7. adım tamamlanmamış (izin verilmemiş veya sekmeden açılmış).

Faydalı adresler:

| Adres | Ne yapar |
|---|---|
| `.../` | Servis ayakta mı, sessiz saatte mi, kurallar ne |
| `.../test?token=...` | Test bildirimi gönderir |
| `.../bekleyen?token=...&saat=10` | **Göndermeden** "şu an ne giderdi" listesini gösterir |
| `.../durum?token=...` | Kaç cihaz kayıtlı, son gönderimler |
| `.../calistir?token=...` | Gerçek turu elle çalıştırır (neler göndereceğini gösterir) |
| `.../calistir?token=...&zorla=1` | Saat beklemeden hemen gönderir (mükerrerleri yine atlar) |

---

## 8b. MiniÇiz gönderimi (yeni)

Bu özellik için **worker.js'in güncel hali yeniden Deploy edilmelidir** (3. adım).
Eski worker'da `/miniciz` endpoint'i yoktur; çağrı 404 döner.

1. Cloudflare → Worker → **Edit code** → `bildirim\worker.js` içeriğinin tamamını yapıştır → **Deploy**.
2. Siteye `pages/miniciz.html` ve güncel `index.html`'i yükle (6. adım), Vercel yayınlasın.
3. Telefonda **MiniÇiz** sayfasını aç ve çizim yapıp **Gönder**'e bas. Bildirim servisi adresi varsayılan olarak hazır gelir:
   ```
   https://aile-paneli-bildirim.mustafadagci19.workers.dev
   ```
   Ayar penceresi sadece farklı bir Worker kullanmak istediğinde açılır.

> Adresi değiştirmek için MiniÇiz'in sağ üstündeki **dişli** düğmesine bas; yeni adres tarayıcıda saklanır.

**Nasıl çalışır?**

- Çizim Firebase'de `/MiniCiz` yolunda **tek kayıt** olarak durur.
- Yeni gönderim aynı kaydın üzerine yazar; önceki çizim silinir.
- Worker, gönderen cihazı hariç tutup diğer cihazlara anlık push atar.
- Resim push'un içinde gitmez; bildirime dokununca MiniÇiz çizimi Firebase'den okur.
- Bu push **sessiz saatlere takılmaz**; gönderdiğin an gider.
- Aynı gönderim iki kez tetiklenirse ikinci bildirim üretilmez (`/BildirimGecmisi/miniciz`).

> ⚠️ `/miniciz` endpoint'i `TEST_TOKEN` istemez; çizimi Firebase'de doğrular. Bu yüzden
> TEST_TOKEN'ı tarayıcıya gizli olarak koymaya gerek yok. Ancak Firebase kuralları herkese
> açık olduğu için adresi bilen biri sahte çağrı yapabilir. Şimdilik aile içi kullanım için
> yeterli; Firebase kurallarını sıkılaştırınca burayı da sıkılaştırabiliriz.

---

## 9. Logları görme (bir şey ters giderse)

Worker sayfasında **Logs** (veya **Observability**) → **Begin log stream**.
Cron her 15 dakikada bir orada görünür. Hata varsa kırmızı satırda yazar.

---

## 10. Sık yapılan hatalar

| Hata / belirti | Sebep | Çözüm |
|---|---|---|
| `SyntaxError` | Kod yarım yapışmış | 3. adımı tekrar yap, dosyanın tamamını kopyala |
| `"VAPID_JWK tanımlı değil"` | Anahtar eklenmemiş veya deploy edilmemiş | 4a-4d tekrar, sonunda **Deploy** |
| `{"hata":"yetkisiz"}` | `token` yanlış | `TEST_TOKEN` değerini kontrol et |
| Testte "Kayıtlı cihaz yok" | Telefon kaydolmamış | 7. adım; iPhone'da **ana ekrandaki simgeden** aç |
| Düğme görünmüyor | İzin reddedilmiş veya sekmede açılmış | Ayarlar → Bildirimler → Aile Paneli → izin ver |
| Bildirim gelmiyor ama test başarılı | Telefon sessize/odak modunda | Rahatsız Etme kapalı olsun |
| Cron hiç çalışmıyor | Yeni kaydedilmiş | 15 dakika bekle; sonra Logs'a bak |

---

## 11. Sonradan yeni kural eklemek

Şu an 3 kural var. Hepsi `worker.js` içinde ayrı fonksiyon:

| Fonksiyon | Kural | Saat |
|---|---|---|
| `havaBekleyen()` | Kalpli şehir için hava durumu | 09:00 |
| `ilacBekleyenler()` | SKT'ye 1 hafta kala | 10:00 |
| `etkinlikBekleyenler()` | Etkinlikte seçili günler (1 hafta / 3 gün / 1 gün önce) + o gün; her etkinlik ayrı bildirim | 10:00 |

Yeni bir kural (örn. nöbet) eklemek için aynı şekilde bir fonksiyon yaz, sonra
`bildirimleriHazirla()` içine ekle:

```js
mesajlar.push(
  ...mesajaCevir('nobet', nobetBekleyenler(env, gecmisNobet || {}), (n) => `🩺 ${n} nöbet`, 'nobet', '/#nobettakip')
);
```

Sonra Cloudflare'de **Edit code → yapıştır → Deploy**.
Sessiz saat, saat kapısı, tekrar engelleme, özetleme, ölü cihaz temizliği hepsi otomatik çalışmaya devam eder.

> Bir kuralı **kalıcı olarak kapatmak** istersen o satırı silmen yeterli. Örn. hava bildirimi istemiyorsan `havaBekleyen` bloğunu kaldır.

---

## 12. Güvenlik notları

- `VAPID_JWK` **gizli anahtar**. `C:\Users\musta\aile-paneli-ozel\vapid-anahtar.txt` proje klasörünün **dışında** duruyor, Vercel/GitHub'a gitmiyor.
- Cloudflare'e girdikten sonra o dosyayı silebilirsin (anahtar Cloudflare'de duruyor). Sadece "anahtarı değiştirmek istersem" diye saklayabilirsin de.
- `TEST_TOKEN` sadece test/durum adresleri içindir; başkası bilse bile sadece bildirim gönderebilir, veri silemez.
- Firebase kuralın şu an herkese açık okuma/yazma. Bu sistem onu değiştirmiyor. Bir gün sıkılaştırmak istersen ayrı iş.
