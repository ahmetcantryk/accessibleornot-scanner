# AccessibleOrNot tarama motoru (PoC)

E-ticaret sitesinin şablonlarını (ürün, kategori, sepet, ödeme, hesap, diğer) keşfeder, her şablondan en fazla 3 temsilî sayfayı masaüstü (1280 px) ve mobil (390 px) genişlikte axe-core ile tarar, bulguları etki × yaygınlık × satın alma akışı formülüyle sıralar ve JSON + Markdown rapor üretir.

## Kurulum

```bash
cd scanner
pnpm install
pnpm exec playwright install chromium
```

`pnpm-workspace.yaml` içindeki `allowBuilds: esbuild: true`, `tsx`'in kullandığı esbuild'in kurulum betiğine izin verir.

## Kullanım

```bash
pnpm scan https://ornek.com            # -> reports/<host>-<YYYY-MM-DD>.json ve .md
pnpm scan ornek.com --out ciktilar     # şema eksikse https:// eklenir
pnpm test                              # birim testleri (node:test) + runner testleri (vitest)
pnpm typecheck
```

Çıkış kodları: `0` tarandı, `1` geçersiz girdi, `2` ana sayfa taranamadı (robots yasağı, bot koruması, ağ hatası), `3` beklenmeyen hata. Günlük stderr'e, tek satırlık JSON özeti stdout'a yazılır.

Girdi zod ile doğrulanır: yalnızca `http(s)`, yalnızca herkese açık alan adları; ayrıca DNS sonrası özel IP kontrolü yapılır (SSRF, aşağıda).

## Runner (kuyruktan iş çekme, ADR-0003 §5.4)

```bash
API_BASE=https://api.accessibleornot.com RUNNER_TOKEN=... pnpm runner   # iş çek -> tara -> sonucu gönder
pnpm runner --claim-only        # yalnız bir iş al, .runner-state/claimed.json'a yaz (GITHUB_OUTPUT has_job=true|false)
pnpm runner --fail-pending "neden"   # alınmış ama işlenmemiş iş varsa API'ye failed bildir
pnpm test:runner                # vitest: sahte HTTP sunucusuyla claim/result akışı, SSRF, günlük sınır, özet
```

- Sonuç gövdesinde üst düzey `metrics` (= `report.metrics`); boyut sınırında kırpma sırası: needsReview örnekleri -> sayfa örnekleri -> sayfaların incomplete dizileri (`pages[].findings` ve `violations` örneksiz kalır) -> sayfalar. `metrics` ve `summary` kırpılmaz. Ayrıntı: `src/api-client.ts` başlığı.
- Sözleşme: `POST /v1/scan-jobs/claim` (`X-Runner-Token`) -> `{success, data: {id, host} | null}` ya da 204; `POST /v1/scan-jobs/:id/result` gövdesi `{status: "completed", score, scoreReliable, engineVersion, pagesScanned, coverage, finalOrigin, summary, report, truncated}` ya da `{status: "failed", score: null, error}` (en çok 500 karakter). 5xx/408/429/ağ hatası 3 kez yeniden denenir.
- Sınırlar: çalıştırma başına en çok `RUNNER_MAX_JOBS` iş (varsayılan 3), toplam `RUNNER_TIME_LIMIT_MIN` dk (varsayılan 20); kalan süre 4 dk'nın altındaysa yeni iş alınmaz, süren tarama kalan süreyi aşarsa `failed` (timeout) bildirilir.
- Site başına sert sınırlar (`src/scan-limits.ts`): toplam süre `SCAN_MAX_MS` (varsayılan 360000 = 6 dk; köken çözümleme + keşif + tarama), en çok `SCAN_MAX_PAGES` sayfa×görünüm (varsayılan 20; aday URL'ler ana sayfa önce, şablonlar arasında round-robin kırpılır), sayfa başına yükleme en çok 30 sn. Süre sınırına takılan tarama hata değildir: `status: "completed"`, `scoreReliable: false`, `scoreCaveat: "Süre sınırı nedeniyle N sayfa tarandı ..."`, `report.limits.timeLimitHit: true`. Runner'ın kalan süresi azsa site süresi "kalan - 30 sn"ye daralır (timeout yerine kısmi sonuç); site süresi + 45 sn aşılırsa son çare timeout + failed. Tarayıcı kapatma en çok 5 sn beklenir.
- Modlar: `full` (varsayılan; tüm şablonlar, masaüstü + mobil) ve `quick` (ana sayfa + en çok 2 şablon sayfası, öncelik ürün > kategori > sepet > ödeme > hesap; yalnız masaüstü; en çok 60 sn; sepet/ödeme yoklaması yok, en çok 1 kategori atlaması). Mod işten gelir (claim yanıtında `mode`); `pnpm runner --mode quick|full` ya da `RUNNER_MODE=quick|full` hepsini zorlar (`job` = işin modu). CLI: `pnpm scan ornek.com --mode quick`. Rapor ve sonuç gövdesinde `mode`.
- İlerleme kalp atışı: `POST /v1/scan-jobs/:id/progress`, gövde `{stage: "discovering"|"templates"|"scanning"|"finishing", pagesDone, pagesTotal, currentUrl, elapsedMs}`. Aşama değişiminde her zaman, sayfa sonrası en az 2 sn aralıkla; tek deneme, 5 sn zaman aşımı, art arda 3 hatadan sonra o iş için kapanır; hata taramayı durdurmaz. `currentUrl` yalnız iş host'unda (www. farkı yok), sorgu/parça atılmış; aksi halde `null`. Bekleyen gönderimler sonuçtan önce (en çok 6 sn) beklenir.
- Günlük sınır: aynı host (www. yok sayılır) 24 saatte en çok 1 tam tarama; defter `.runner-state/hosts.json`, Actions'ta `actions/cache` ile taşınır. API de kontrol eder.
- SSRF: hedef host ve her yönlendirme adımı DNS'le çözülür; özel/ayrılmış aralık (RFC1918, loopback, 169.254/16, 100.64/10, fc00::/7, fe80::/10, IPv4-mapped IPv6, NAT64, 6to4) reddedilir. HTTP istekleri (`robots.txt`, köken çözümleme, yoklama) yönlendirmeleri elle izler; tarayıcı istekleri `context.route` ile kontrol edilir, tarayıcıdaki yönlendirme sonrası son URL `loadPage` içinde kontrol edilir.
- Rapor JSON'unda `summary`: skor, en kritik 3 bulgu (Türkçe başlık/açıklama + WCAG), taranan şablonlar, tarih, "otomatik tarama ~%57" dürüstlük notu (ilk bulgular e-postası için).
- İş akışı: `.github/workflows/scan-runner.yml` (saatlik cron + elle tetikleme; kuyruk boşsa Playwright kurulmadan biter).

## Akış

1. **Köken çözümleme**: yönlendirmeler izlenir (ör. `a.example` -> `www.b.example`); robots.txt asıl kökten okunur.
2. **robots.txt** (`src/politeness.ts`): `AccessibleOrNotBot` adına yorumlanır. 4xx = kısıt yok, 5xx/ağ hatası = tamamen yasak (temkinli), HTML'e yönlenen robots = geçersiz sayılır. `Crawl-delay` 1 sn'den büyükse uygulanır.
3. **Keşif** (`src/discover.ts`): ana sayfa açılır, iç linkler toplanır, URL desenleriyle şablonlara ayrılır (`src/classify.ts`: Shopify, WooCommerce, Shopware, ikas, Ticimax, Akinon ve yaygın TR desenleri). Ana sayfada ürün linki yoksa en fazla 3 kategori sayfasına inilir (vitrin -> liste -> ürün). Sepet/ödeme link olarak yoksa platformun bilinen yolları hafif GET ile yoklanır (robots izin veriyorsa). Her şablondan en fazla 3 sayfa, farklı bölümlerden seçilir.
4. **Tarama** (`src/scan.ts`): her görünüm için ayrı tarayıcı bağlamı; çerez bannerı önce "reddet", yoksa "kabul et", yoksa metinsiz kapatma düğmesi yedeğiyle kapatılır; axe etiketleri `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice`. Her ihlalde `category`: kuralın etiketlerinde WCAG 2.x düzey etiketi (wcag2a/aa, wcag21a/aa, wcag22aa) varsa `wcag`, yoksa `best-practice` (`src/wcag.ts`). axe "incomplete" sonuçları sayfa başına `incomplete` olarak saklanır. axe-core 4.14 (`@axe-core/playwright` 4.13 adaptörü; `pnpm-workspace.yaml` override'ı ve `axeSource` ile tek kopya 4.14).
4a. **İkinci motor: IBM Equal Access** (`src/ibm.ts`, `src/ibm-rules.ts`, `src/engine-merge.ts`; ADR-0005 §4.1): axe'den sonra aynı sayfa ve görünümde `accessibility-checker-engine`'in `ace.js`'i CDP evaluate ile enjekte edilir (CSP'ye takılmaz; `addScriptTag` CSP'li sitede hata veriyor), `WCAG_2_2` kural kümesiyle koşar, yalnız `VIOLATION` + `FAIL` alınır. Kural -> WCAG ölçütü eşlemesi IBM'in kendi kural kümesi meta verisinden (`ruleId` + `reasonId`, kontrol noktası numarası); WCAG ölçütüne bağlanmayan sonuç (öneri, HTML/ARIA geçerliliği) alınmaz. Birleştirme anahtarı: sayfa + görünüm + öğe (normalize XPath; axe hedefi sayfada XPath'e çevrilir) + WCAG ölçütü. Örtüşen bulgu axe kuralında `engines: ["axe","ibm"]`, `confirmedBy: 2` ("2 motor doğruladı"); IBM'e özgü bulgu `ruleId: "ibm-<kural>"`, `engines: ["ibm"]`, `category: "wcag"`, **`scoreEligible: false`** (kalibrasyona kadar skor, `totalFindings` ve `topFindings` dışında; `summary.ibmOnlyCount`, raporda "Ek bulgular" bölümü). Aynı sorunu farklı öğeye yazan kural çiftleri için küçük eşdeğerlik tablosu (`EQUIVALENT_RULES`). Süre site bütçesine dahil, sayfa başına en çok 10 sn; hata ya da süre aşımı sayfayı düşürmez (`pages[].engineRuns.ibm.status`). `SCAN_ENGINES=axe,ibm` (varsayılan; `axe` zorunlu), hızlı ve tam modda aynı. Türkçe metin: `RULE_TEXT_TR_IBM` (`src/rule-text-tr.ts`); eksikler `pnpm ibm:missing-text`. Lisans: Apache-2.0 (`NOTICE`).
4b. **Görsel kanıt** (`src/shot-math.ts`, `src/shot-collector.ts`, `src/shots.ts`, `src/shot-upload.ts`): taranan sayfada axe/IBM'den sonra. Ana sayfa: tam sayfa JPEG (masaüstü 1280, mobil 390; hızlı modda mobil, masaüstü sayfası geçici 390 px'e indirilerek), kalite 80 ve yükseklik merdiveni (4000/3000/2000 px masaüstü) ile hedef ≤ 400 KB, sınır 1 MB. Ana sayfa yüklenirken görseller serbest (diğer sayfalarda engelli). Bulgu: skora giren her kuralın ilk hedef öğesi merkeze kaydırılır, kırmızı çerçeve çizilir, öğe + 24 px kırpılır (en çok 600×400; hızlı modda etkiye göre ilk 3, tam modda en çok 40). Süre: `SCAN_SHOTS_MAX_MS` (varsayılan 20000, 0 = kapalı), yalnız görüntü işi sayılır; aşınca kalanlar atlanır ve ilerleme gövdesine `events: [{key: "shotsSkipped", params: {count, seconds}}]` gider. Runner görüntüleri sonuçtan önce `PUT /v1/scan-jobs/:id/assets/:name` ile yükler; rapor (`report.shots.home`, `findings[].shotKey`) yalnız yüklenen adları taşır. CLI görüntüleri `<rapor>-shots/` dizinine yazar.
5. **Sayfa metrikleri** (`src/metrics.ts`, `src/lighthouse.ts`): axe taramasından sonra aynı Chromium'a (`--remote-debugging-port`, yalnız 127.0.0.1) puppeteer-core ile bağlanılır ve Lighthouse 13 koşar: `performance, accessibility, best-practices, seo`, mobil, `throttlingMethod: simulate`. Yalnız tam modda: ana sayfa + şablon başına 1 (en çok 5), yalnız axe'nin başarıyla taradığı sayfalar. Hızlı modda kapalı (`status: "disabled"`, not "Performans ve SEO metrikleri gelişmiş taramada"). axe'den sonra, ayrı bütçeyle koşar: `SCAN_METRICS_MAX_MS` (varsayılan 120000; tam site en çok 360 + 120 sn). Kalan metrik bütçesi 15 sn'nin altındaysa kalan sayfalar atlanır (`partial`), tek ölçüm en çok 45 sn. Runner'ın kalan süresi azsa önce metrik bütçesi kısılır, sonra axe süresi. Sonuç `report.metrics` (`status: complete|partial|skipped|disabled`, sayfa başına puanlar + LCP/CLS/TBT/FCP/TTFB/aktarım/istek, `summary` = sayfa medyanı). `SCAN_METRICS=0` ölçümü kapatır. Lighthouse yalnız ilk ölçümde yüklenir (~3 sn).
6. **Öncelik ve skor** (`src/priority.ts`), **incelenmeli** (`src/needs-review.ts`), **rapor** (`src/report.ts`). Rapor: `findings` (WCAG + best-practice, `category` ile), `pages[].findings` (sayfa×görünüm başına `{ruleId, impact, category, count, samples: [{selector, html}]}`, en çok 3 örnek; taranamayan sayfada boş dizi), `needsReview` (kural başına şablonlar, düğüm sayısı, en fazla 3 örnek, Türkçe başlık/açıklama), `summary.bestPracticeCount`, `summary.needsReviewCount`.

## Formüller

- **Öncelik** = etki ağırlığı (critical 4, serious 3, moderate 2, minor 1) × etkilenen benzersiz sayfa sayısı × (sepet/ödeme şablonunda görüldüyse 1.5). Aynı URL masaüstü + mobilde bir sayfa sayılır.
- **Sayfa skoru** = 100 × geçen kural / (geçen kural + Σ ihlal edilen kuralların etki ağırlığı). Yalnız `wcag` kategorisi sayılır; best-practice ihlal/geçişleri ve "incelenmeli" düğümler skoru ve `summary.topFindings`'i etkilemez.
- Skora yalnız `scoreEligible: true` ihlaller girer (axe WCAG kuralları). IBM'e özgü bulgular ve best-practice girmez.
- **Site skoru** = şablon skorlarının ağırlıklı ortalaması (sepet/ödeme ×1.5). Taranan sayfa×görünüm oranı %50'nin altındaysa skor "GÜVENİLMEZ" işaretlenir.

Skor, otomatik testin yakalayabildiği kısmı ölçer; WCAG/EAA uyum beyanı değildir.

## Nezaket ve etik kurallar

- User-agent her istekte açıkça `AccessibleOrNotBot/0.1 (+https://accessibleornot.com)`. Gizlenme (stealth), parmak izi sahteleme ya da CAPTCHA çözme yok.
- Host başına belge isteği en fazla 1/sn (paylaşılan sıra; keşif, yoklama, tarama ve Lighthouse ölçümü dahil). axe taramasında görsel ve medya indirilmez; Lighthouse ölçümünde (en çok 5 sayfa) görseller indirilir, çünkü LCP ve aktarım boyutu görselsiz ölçülemez. Lighthouse sekmesinin her isteği de SSRF kontrolünden geçer (puppeteer istek yakalama) ve aynı bot UA'sını taşır.
- Bot koruması görülürse bir kez beklenir, geçmezse sayfa `blocked` olur; art arda 3 engelde site taraması durur (`skipped`).
- Yalnızca herkese açık sayfalar; giriş yapılmaz, sepete ürün eklenmez, form gönderilmez.

## Yedek yollar (gerçek taramalardan)

- **Headless shell parmak izi**: Playwright'ın varsayılan headless shell yapısı bir CDN arkasındaki büyük bir perakende sitesi'da HTTP/2 düzeyinde kesildi (`ERR_HTTP2_PROTOCOL_ERROR`, varsayılan UA ile 403). Motor tam Chromium'un yeni headless kipini (`channel: 'chromium'`) kullanır; aynı bot UA'sıyla 200 döner. Bu da başarısız olursa HTTP/1.1 ile bir kez daha denenir.
- **Cloudflare WAF**: bir perakende sitesi ana sayfayı veriyor, sonraki sayfalara 403 "Sorry, you have been blocked" dönüyor. Aşılmaz; müşteri sitelerinde çözüm, site sahibinin UA'mızı/IP'mizi WAF'ta izinli listeye alması (doğrulanmış alan adı akışı).

## Bilinen sınırlar

- Sepet ve ödeme boş sepetle taranır; dolu sepet, adres ve kart formu adımları kapsam dışı.
- Şablon sınıflandırması URL sezgiseldir; sayfa içi sinyaller (JSON-LD `Product`, `og:type`) henüz kullanılmıyor.
- Ürün seçimi ilk dolu kategoriden gelir; ürün çeşitliliği sınırlı olabilir.
- Çerez bannerının kendi erişilebilirliği ayrıca denetlenmiyor (banner kapatıldıktan sonra taranır).
