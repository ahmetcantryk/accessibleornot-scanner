/**
 * Raporda her bulgunun yanında gösterilen "nasıl düzeltilir" metinleri (Türkçe, geliştiriciye hitap).
 *
 * Kapsam: rule-text-tr.ts'teki tüm kurallar (RULE_TEXT_TR ile aynı anahtar seti; test ile doğrulanır).
 * Platform notları yalnızca kaynağı olan bilgiler içindir:
 *  - Shopify ürün medyası alt metni: https://help.shopify.com/en/manual/products/product-media/add-alt-text
 *  - Shopify tema erişilebilirlik ilkeleri: https://shopify.dev/docs/storefronts/themes/best-practices/accessibility
 *  - WordPress/WooCommerce medya "Alternatif metin" alanı ve language_attributes():
 *    https://developer.wordpress.org/reference/functions/language_attributes/
 *  - Shopware 6 medya meta verileri (alt metin): https://docs.shopware.com/en/shopware-6-en/content/media
 *  - ikas alt metin: https://support.ikas.com/tr/seo-alanlari
 *  - Ticimax resim alt etiketi: https://www.destekalani.com/Icerik/resimlere-alt-etiket-ekleme-ozelligi-319
 *  - axe-core kural listesi: https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md
 */
export type FixPlatform = 'shopify' | 'woocommerce' | 'shopware' | 'ikas' | 'ticimax';
export type FixEffort = 'dakika' | 'saat' | 'gün';

export interface RuleFixTr {
  readonly fix: string;
  readonly example?: { readonly before: string; readonly after: string };
  readonly platformNotes?: Partial<Record<FixPlatform, string>>;
  readonly effort: FixEffort;
}

export const RULE_FIX_TR: Readonly<Record<string, RuleFixTr>> = {
  'image-alt': {
    fix: `Her <img> öğesine alt niteliği ekleyin. Ürün görselinde ürünü ve ayırt edici özelliğini yazın (renk, açı, model); yalnız süs amaçlı görsellerde alt="" kullanın. Alt metin dosya adı ya da "görsel", "resim" gibi boş bir kelime olmasın. Lazy-load betiği görseli değiştiriyorsa alt niteliğinin de taşındığını kontrol edin.`,
    example: {
      before: `<img src="/urun/kaban-lacivert-1.jpg">`,
      after: `<img src="/urun/kaban-lacivert-1.jpg" alt="Lacivert yün kaban, önden görünüm">`,
    },
    platformNotes: {
      shopify: `Yönetim panelinde Products > ürün > medya öğesi > Add alt text. Çok ürün varsa alt metinler CSV ile toplu yüklenebilir (en fazla 512 karakter; 125 altı önerilir).`,
      woocommerce: `Ürün görselleri WordPress medya kütüphanesinden gelir: Medya > Kütüphane > görsel > "Alternatif metin" alanı.`,
      shopware: `İçerik > Medya > dosya > meta veriler bölümündeki alt metin alanı. Galeri görselinde alt metin yoksa Shopware ürün adını kullanır; bu, tekrarlanan metin sorununa yol açabilir.`,
      ikas: `Ürün oluşturulurken alt etiketler başlıktan otomatik üretilir; SEO bölümünden düzenlenir. Tema görsellerinde (banner, slayt) tema editöründe görselin üzerindeki kalem simgesiyle alt metin eklenir.`,
      ticimax: `Ürünler > Ürün Yönetimi > ürünün resim alanı > görsel düzenleme bölümünden alt etiket tanımlanır; toplu düzenleme de mümkün. Yeni ürünlerde alt etiket ürün adından otomatik doldurulur.`,
    },
    effort: 'saat',
  },
  'role-img-alt': {
    fix: `role="img" verilmiş öğeye aria-label ya da aria-labelledby ile anlamını söyleyen bir ad verin. Öğe yalnız süsse role="img" niteliğini kaldırıp aria-hidden="true" ekleyin. Yıldız puanı, rozet, ödeme ikonu gibi öğelerde sık görülür.`,
    example: {
      before: `<span class="rating" role="img"></span>`,
      after: `<span class="rating" role="img" aria-label="5 üzerinden 4 yıldız"></span>`,
    },
    effort: 'dakika',
  },
  'svg-img-alt': {
    fix: `role="img" taşıyan SVG'ye ilk alt öğe olarak bir <title> ekleyin ya da aria-label verin. SVG bir düğme veya linkin içindeyse adı düğmeye verin, SVG'yi aria-hidden="true" ile gizleyin.`,
    example: {
      before: `<svg role="img" viewBox="0 0 24 24"><path d="..."/></svg>`,
      after: `<svg role="img" viewBox="0 0 24 24"><title>Ücretsiz kargo</title><path d="..."/></svg>`,
    },
    effort: 'dakika',
  },
  'input-image-alt': {
    fix: `<input type="image"> öğesine düğmenin yaptığı işi söyleyen bir alt metin ekleyin (görselin neye benzediğini değil). Mümkünse görsel düğme yerine metinli bir <button> kullanın.`,
    example: {
      before: `<input type="image" src="/img/ara.png">`,
      after: `<input type="image" src="/img/ara.png" alt="Ara">`,
    },
    effort: 'dakika',
  },
  'link-name': {
    fix: `İçinde yalnız ikon ya da görsel olan linklere bir ad verin: aria-label, görsel gizli bir metin (sr-only sınıfı) ya da linkteki görselin alt metni. İkonu aria-hidden="true" ile gizleyin. Adı, linkin nereye gittiğini söylesin (ör. "Sepet", "Instagram hesabımız").`,
    example: {
      before: `<a href="/sepet"><svg class="icon-bag">...</svg></a>`,
      after: `<a href="/sepet" aria-label="Sepet (2 ürün)"><svg class="icon-bag" aria-hidden="true">...</svg></a>`,
    },
    effort: 'saat',
  },
  'button-name': {
    fix: `İkon düğmelerine (sepete ekle, menü, kapat, favori) aria-label ya da görsel gizli metin ekleyin; ikonu aria-hidden="true" ile gizleyin. Ürün listesinde aynı adlı çok sayıda düğme varsa ürünü de ada katın (ör. "Lacivert kabanı sepete ekle").`,
    example: {
      before: `<button class="add-to-cart"><i class="icon-cart"></i></button>`,
      after: `<button class="add-to-cart" aria-label="Lacivert kabanı sepete ekle"><i class="icon-cart" aria-hidden="true"></i></button>`,
    },
    effort: 'saat',
  },
  'color-contrast': {
    fix: `Normal metinde metin ile arka plan arasında en az 4.5:1, büyük metinde (24px ve üstü ya da yaklaşık 18.7px kalın) en az 3:1 kontrast sağlayın. En sık sorunlu yerler: üstü çizili eski fiyat, açık gri yer tutucu metin, açık renkli banner üstündeki beyaz yazı. Rengi tek tek değil, tema renk değişkenlerinden düzeltin.`,
    example: {
      before: `<s class="price-old" style="color:#aaaaaa">1.299 TL</s>`,
      after: `<s class="price-old" style="color:#767676">1.299 TL</s>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri aynı eşikleri ister: küçük metin 4.5:1, büyük metin ve ikon/kenarlık 3:1.`,
    },
    effort: 'saat',
  },
  label: {
    fix: `Her form alanına görünür bir <label for="..."> bağlayın; yer tutucu (placeholder) metin etiket yerine geçmez, yazmaya başlayınca kaybolur. Görsel tasarım etiket istemiyorsa (ör. üstteki arama kutusu) aria-label kullanın.`,
    example: {
      before: `<input type="email" name="email" placeholder="E-posta adresiniz">`,
      after: `<label for="bulten-eposta">E-posta adresiniz</label>\n<input type="email" id="bulten-eposta" name="email">`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri: tüm form alanlarında for niteliğiyle bağlı bir etiket olmalı, zorunlu alanlarda required kullanılmalı.`,
    },
    effort: 'saat',
  },
  'aria-input-field-name': {
    fix: `role="combobox", "searchbox", "textbox", "listbox", "spinbutton" gibi rollerle yapılmış özel alanlara aria-label ya da görünür bir etikete işaret eden aria-labelledby ekleyin. Mümkünse özel bileşen yerine yerel <input> veya <select> kullanın.`,
    example: {
      before: `<div role="combobox" aria-expanded="false">Sırala</div>`,
      after: `<div role="combobox" aria-expanded="false" aria-label="Sıralama ölçütü">Önerilen</div>`,
    },
    effort: 'dakika',
  },
  'select-name': {
    fix: `Beden, renk, adet seçicilerine görünür bir <label for="..."> bağlayın. Ürün kartlarında görünür etiket yoksa aria-label kullanın ve ürünü de ada katın.`,
    example: {
      before: `<select name="beden"><option>S</option><option>M</option></select>`,
      after: `<label for="beden">Beden</label>\n<select id="beden" name="beden"><option>S</option><option>M</option></select>`,
    },
    effort: 'dakika',
  },
  'target-size': {
    fix: `Tıklanabilir öğeleri en az 24×24 CSS pikseli yapın ya da komşu hedeflerle aralarında bu ölçüyü sağlayacak boşluk bırakın (WCAG 2.2, 2.5.8). İkonu büyütmek gerekmez; padding ya da min-width/min-height ile tıklama alanını genişletin. Renk kutucukları, sayfalama ve adet artı/eksi düğmeleri sık sorunludur.`,
    example: {
      before: `<button class="swatch" style="width:16px;height:16px" aria-label="Kırmızı"></button>`,
      after: `<button class="swatch" style="min-width:24px;min-height:24px" aria-label="Kırmızı"></button>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri birincil kontrol ve linkler için daha yüksek bir eşik koyar: en az 44×44 piksel.`,
    },
    effort: 'saat',
  },
  'nested-interactive': {
    fix: `Bir link ya da düğmenin içine başka bir tıklanabilir öğe koymayın. Ürün kartında tüm kartı saran link yerine linki yalnız ürün adına verin ve tıklama alanını CSS ile (::after, position:absolute) karta yayın; favori ve sepet düğmelerini linkin kardeşi yapın.`,
    example: {
      before: `<a href="/kaban" class="card">Lacivert kaban <button>Favorilere ekle</button></a>`,
      after: `<div class="card"><a href="/kaban" class="card-link">Lacivert kaban</a>\n<button>Favorilere ekle</button></div>`,
    },
    effort: 'saat',
  },
  'scrollable-region-focusable': {
    fix: `overflow ile kaydırılan alanlar klavyeyle odaklanabilmeli: kapsayıcıya tabindex="0", role="region" ve aria-label verin ya da içinde odaklanabilir bir öğe (link, düğme) bulunduğundan emin olun. Ürün şeritleri, beden tabloları ve sepet çekmecesi sık sorunludur.`,
    example: {
      before: `<div class="product-strip" style="overflow-x:auto">...</div>`,
      after: `<div class="product-strip" style="overflow-x:auto" tabindex="0" role="region" aria-label="Benzer ürünler">...</div>`,
    },
    effort: 'dakika',
  },
  'meta-viewport': {
    fix: `viewport meta etiketinden user-scalable=no ve maximum-scale değerlerini kaldırın (tutmanız gerekiyorsa axe en az 2 ister, 5 önerilir). Form alanına odaklanınca iOS'un otomatik yakınlaştırmasını engellemek için yakınlaştırmayı kapatmayın; alanların yazı boyutunu 16px yapın.`,
    example: {
      before: `<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">`,
      after: `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri temanın maximum-scale ve user-scalable="no" kullanmamasını ister; etiket genellikle layout/theme.liquid içindedir.`,
    },
    effort: 'dakika',
  },
  'avoid-inline-spacing': {
    fix: `style niteliğinde letter-spacing, word-spacing ya da line-height için !important kullanmayın; bu değerleri stil dosyasına taşıyın. Böylece kullanıcının kendi okuma ayarları (eklenti ya da kullanıcı stil dosyası) uygulanabilir.`,
    example: {
      before: `<p style="line-height:1.1 !important">Kargo 2 iş gününde çıkar.</p>`,
      after: `<p class="shipping-note">Kargo 2 iş gününde çıkar.</p>`,
    },
    effort: 'dakika',
  },
  'html-has-lang': {
    fix: `<html> öğesine sayfanın dilini ekleyin: Türkçe sayfalarda lang="tr". Çok dilli mağazada değer, o anki dile göre şablondan basılmalı.`,
    example: {
      before: `<html>`,
      after: `<html lang="tr">`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri: lang değerini request.locale.iso_code ile basın; layout/theme.liquid içinde <html lang="{{ request.locale.iso_code }}">.`,
      woocommerce: `WordPress temalarında header.php içinde <html <?php language_attributes(); ?>> olmalı; değer Ayarlar > Genel > Site dili'nden gelir.`,
    },
    effort: 'dakika',
  },
  'html-lang-valid': {
    fix: `lang değerini geçerli bir BCP 47 koduyla yazın: "tr" ya da "tr-TR". "turkish", "TR_tr" ya da alt çizgili kodlar geçersizdir.`,
    example: {
      before: `<html lang="tr_TR">`,
      after: `<html lang="tr-TR">`,
    },
    effort: 'dakika',
  },
  'document-title': {
    fix: `Her sayfaya içeriğini söyleyen, sayfaya özgü bir <title> verin; önce sayfanın konusu, sonra mağaza adı. Ürün, kategori ve arama sonuç sayfalarında başlık şablondan dinamik üretilmeli.`,
    example: {
      before: `<title></title>`,
      after: `<title>Lacivert Yün Kaban | Mağaza Adı</title>`,
    },
    platformNotes: {
      woocommerce: `Klasik WordPress temalarında başlığı WordPress'in üretmesi için temada add_theme_support( 'title-tag' ) bulunmalı.`,
    },
    effort: 'dakika',
  },
  'frame-title': {
    fix: `Her <iframe> öğesine içeriğini söyleyen bir title niteliği verin (ör. "Mağaza konumu haritası", "Ürün tanıtım videosu", "Kart bilgileri"). Üçüncü taraf gömme kodlarında (YouTube, harita, canlı destek) title genelde eksik gelir; kodu sayfaya eklerken siz ekleyin.`,
    example: {
      before: `<iframe src="https://www.youtube.com/embed/abc123"></iframe>`,
      after: `<iframe src="https://www.youtube.com/embed/abc123" title="Kabanın kumaş ve dikiş detayları videosu"></iframe>`,
    },
    effort: 'dakika',
  },
  'aria-allowed-attr': {
    fix: `Öğenin rolünün desteklemediği ARIA niteliğini kaldırın ya da role uygun karşılığını kullanın. Örneğin bir <button> aria-checked desteklemez; basılı durumu aria-pressed ile verin.`,
    example: {
      before: `<button class="size" aria-checked="true">M</button>`,
      after: `<button class="size" aria-pressed="true">M</button>`,
    },
    effort: 'dakika',
  },
  'aria-required-attr': {
    fix: `Rolün zorunlu niteliklerini ekleyin ve durum değiştikçe JavaScript ile güncelleyin: role="slider" için aria-valuenow, role="checkbox" için aria-checked, role="combobox" için aria-expanded. Mümkünse yerel öğe kullanın (<input type="range">, <input type="checkbox">); bu nitelikler kendiliğinden gelir.`,
    example: {
      before: `<div role="slider" aria-label="En yüksek fiyat"></div>`,
      after: `<div role="slider" aria-label="En yüksek fiyat" aria-valuemin="0" aria-valuemax="5000" aria-valuenow="2500" tabindex="0"></div>`,
    },
    effort: 'saat',
  },
  'aria-required-children': {
    fix: `Kapsayıcı rolün gerektirdiği alt öğeleri doğru rolle işaretleyin: role="listbox" içinde role="option", role="tablist" içinde role="tab", role="menu" içinde role="menuitem". Aradaki süs amaçlı sarmalayıcılara role="none" verin ya da kaldırın.`,
    example: {
      before: `<ul role="listbox" aria-label="Beden"><li>S</li><li>M</li></ul>`,
      after: `<ul role="listbox" aria-label="Beden"><li role="option" aria-selected="false">S</li><li role="option" aria-selected="true">M</li></ul>`,
    },
    effort: 'saat',
  },
  'aria-required-parent': {
    fix: `Rolü bir kapsayıcı gerektiren öğeyi doğru kapsayıcının içine alın: role="tab" bir role="tablist" içinde, role="option" bir role="listbox" içinde olmalı. Ürün detay sekmelerinde (Açıklama, Yorumlar, Kargo) sık görülür.`,
    example: {
      before: `<div><button role="tab">Açıklama</button><button role="tab">Yorumlar</button></div>`,
      after: `<div role="tablist"><button role="tab" aria-selected="true">Açıklama</button><button role="tab" aria-selected="false">Yorumlar</button></div>`,
    },
    effort: 'saat',
  },
  'aria-valid-attr-value': {
    fix: `ARIA niteliklerine yalnız izin verilen değerleri yazın: aria-expanded için "true"/"false" ("yes", "1" değil). aria-controls, aria-labelledby ve aria-describedby sayfada gerçekten var olan kimliklere işaret etmeli.`,
    example: {
      before: `<button aria-expanded="yes" aria-controls="mini-sepet">Sepet</button>`,
      after: `<button aria-expanded="false" aria-controls="mini-sepet">Sepet</button>\n<div id="mini-sepet" hidden>...</div>`,
    },
    effort: 'dakika',
  },
  'aria-hidden-focus': {
    fix: `aria-hidden="true" verilen bölümün içindeki link ve düğmeler klavyeyle odaklanamamalı. Kapalı çekmece ve modallerde aria-hidden yerine inert niteliği ya da hidden/display:none kullanın; slider kopyalarında içteki odaklanabilir öğelere tabindex="-1" verin.`,
    example: {
      before: `<div class="cart-drawer" aria-hidden="true"><a href="/odeme">Ödemeye geç</a></div>`,
      after: `<div class="cart-drawer" inert><a href="/odeme">Ödemeye geç</a></div>`,
    },
    effort: 'saat',
  },
  'aria-command-name': {
    fix: `role="button", "link" ya da "menuitem" verilmiş öğeye görünür metin ya da aria-label ile ad verin. En iyisi <div role="button"> yerine gerçek bir <button> kullanmak; klavye desteği de kendiliğinden gelir.`,
    example: {
      before: `<div role="button" class="modal-close"></div>`,
      after: `<button type="button" class="modal-close" aria-label="Kapat"></button>`,
    },
    effort: 'dakika',
  },
  'aria-progressbar-name': {
    fix: `role="progressbar" öğesine neyi gösterdiğini söyleyen aria-label ya da aria-labelledby ekleyin. Sepetteki "ücretsiz kargoya kalan tutar" çubuğu tipik örnektir; görünür metin varsa aria-labelledby ile ona bağlayın.`,
    example: {
      before: `<div role="progressbar" aria-valuenow="70" aria-valuemin="0" aria-valuemax="100"></div>`,
      after: `<div role="progressbar" aria-valuenow="70" aria-valuemin="0" aria-valuemax="100" aria-label="Ücretsiz kargoya ilerleme"></div>`,
    },
    effort: 'dakika',
  },
  'aria-toggle-field-name': {
    fix: `role="checkbox", "radio", "switch" ya da "menuitemcheckbox" verilmiş öğeye ad verin. Renk kutucuklarında ad, rengin adı olmalı; yalnız arka plan rengi ekran okuyucuya bir şey söylemez.`,
    example: {
      before: `<span role="radio" aria-checked="false" style="background:#1f2a44"></span>`,
      after: `<span role="radio" aria-checked="false" aria-label="Lacivert" tabindex="0" style="background:#1f2a44"></span>`,
    },
    effort: 'dakika',
  },
  'aria-roles': {
    fix: `role değerini ARIA tanımındaki geçerli rollerden biriyle değiştirin ya da kaldırın. "dropdown", "carousel", "slide" gibi uydurma roller geçersizdir; yazım hataları da (ör. "buton") bu kurala takılır.`,
    example: {
      before: `<div role="dropdown" class="filters">...</div>`,
      after: `<div class="filters">...</div>`,
    },
    effort: 'dakika',
  },
  'duplicate-id-aria': {
    fix: `aria-labelledby, aria-describedby ve <label for> ile işaret edilen kimlikler sayfada tek olmalı. Ürün kartı ya da hızlı bakış penceresi döngüyle basılıyorsa kimliğe ürün numarasını ekleyin.`,
    example: {
      before: `<label for="adet">Adet</label><input id="adet">  <!-- her kartta aynı -->`,
      after: `<label for="adet-48213">Adet</label><input id="adet-48213">`,
    },
    effort: 'saat',
  },
  list: {
    fix: `<ul> ve <ol> öğelerinin doğrudan altında yalnız <li> (ve <script>/<template>) bulunsun. Sarmalayıcı <div> gerekiyorsa <li> içine alın.`,
    example: {
      before: `<ul class="breadcrumb"><div><a href="/">Ana sayfa</a></div></ul>`,
      after: `<ul class="breadcrumb"><li><a href="/">Ana sayfa</a></li></ul>`,
    },
    effort: 'dakika',
  },
  listitem: {
    fix: `<li> öğelerini bir <ul> ya da <ol> içine alın. Yapı gerçekten liste değilse <li> yerine <div> kullanın.`,
    example: {
      before: `<div class="menu"><li><a href="/kadin">Kadın</a></li></div>`,
      after: `<ul class="menu"><li><a href="/kadin">Kadın</a></li></ul>`,
    },
    effort: 'dakika',
  },
  'definition-list': {
    fix: `<dl> içinde yalnız <dt>/<dd> çiftleri (ya da bunları saran <div>) bulunsun. Ürün özellikleri listesinde "Kumaş: %100 yün" gibi satırlar için uygun yapı budur.`,
    example: {
      before: `<dl><span>Kumaş</span><dd>%100 yün</dd></dl>`,
      after: `<dl><dt>Kumaş</dt><dd>%100 yün</dd></dl>`,
    },
    effort: 'dakika',
  },
  'empty-heading': {
    fix: `Boş başlık öğelerini kaldırın ya da metin verin. Başlığın içinde yalnız ikon ya da görsel varsa görsele alt metin ekleyin. Başlık etiketini yalnız yazı stili için kullanmayın; stil için CSS sınıfı yeterli.`,
    example: {
      before: `<h2 class="section-title"></h2>`,
      after: `<h2 class="section-title">Çok satanlar</h2>`,
    },
    effort: 'dakika',
  },
  'heading-order': {
    fix: `Başlık düzeyini görünüşe göre değil, yapıya göre seçin; düzey atlamayın (H2'den sonra H3 gelir). Görünüş farklı olacaksa düzeyi koruyup CSS ile boyutlandırın. Ürün sayfasında tipik yapı: H1 ürün adı, H2 Ürün açıklaması, H2 Yorumlar.`,
    example: {
      before: `<h1>Lacivert yün kaban</h1>\n<h4>Ürün açıklaması</h4>`,
      after: `<h1>Lacivert yün kaban</h1>\n<h2 class="text-sm">Ürün açıklaması</h2>`,
    },
    effort: 'saat',
  },
  'link-in-text-block': {
    fix: `Paragraf içindeki linkleri yalnız renkle ayırmayın: alt çizgi verin. Alt çizgi istemiyorsanız link rengi çevre metinle en az 3:1 kontrast sağlamalı ve odak/üzerine gelme durumunda ek bir işaret (alt çizgi) göstermeli.`,
    example: {
      before: `<p>Ayrıntılar için <a href="/iade" style="text-decoration:none">iade koşulları</a>na bakın.</p>`,
      after: `<p>Ayrıntılar için <a href="/iade" style="text-decoration:underline">iade koşulları</a>na bakın.</p>`,
    },
    effort: 'dakika',
  },
  'autocomplete-valid': {
    fix: `autocomplete niteliğine yalnız HTML standardındaki değerleri yazın: name, email, tel, street-address, postal-code, address-level1 (il), address-level2 (ilçe), cc-number. Türkçe ya da uydurma değerler geçersizdir; otomatik doldurmayı kapatmak için yalnız "off" kullanılabilir.`,
    example: {
      before: `<input type="tel" name="telefon" autocomplete="telefon">`,
      after: `<input type="tel" name="telefon" autocomplete="tel">`,
    },
    effort: 'dakika',
  },
  'valid-lang': {
    fix: `Sayfa içinde başka dildeki bölümleri işaretlerken geçerli bir dil kodu kullanın: İngilizce için "en", Almanca için "de". Değer boş ya da "english" gibi bir kelime olmamalı.`,
    example: {
      before: `<span lang="english">Limited Edition</span>`,
      after: `<span lang="en">Limited Edition</span>`,
    },
    effort: 'dakika',
  },
  'video-caption': {
    fix: `Konuşma ya da anlamlı ses içeren <video> öğelerine <track kind="captions"> ile Türkçe altyazı (WebVTT) ekleyin. YouTube/Vimeo gömmelerinde altyazıyı o platforma yükleyin. Sessiz, yalnız görsel tanıtım videolarında altyazı gerekmez; bu durumda bulguyu "incelendi" olarak kapatın.`,
    example: {
      before: `<video src="/video/kaban.mp4" controls></video>`,
      after: `<video src="/video/kaban.mp4" controls>\n  <track kind="captions" src="/video/kaban.tr.vtt" srclang="tr" label="Türkçe" default>\n</video>`,
    },
    effort: 'saat',
  },
  bypass: {
    fix: `Sayfanın en başına, odaklanınca görünen bir "İçeriğe atla" linki ekleyin ve ana içeriği <main> ile işaretleyin. Başlık yapısı ve bölge (landmark) kullanımı da bu kuralı karşılar; ama klavye kullanıcısı için en hızlı yol atlama linkidir.`,
    example: {
      before: `<body><header>...</header><div class="content">...</div>`,
      after: `<body><a class="skip-link" href="#icerik">İçeriğe atla</a>\n<header>...</header><main id="icerik" tabindex="-1">...</main>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri: atlama linki bulunmalı ve odaklanınca görünmeli; ana içerik kapsayıcısı tabindex="-1" taşımalı.`,
    },
    effort: 'dakika',
  },
  tabindex: {
    fix: `0'dan büyük tabindex değerlerini kaldırın. Klavye sırasını HTML'deki sırayla belirleyin; yalnız tabindex="0" (odaklanabilir yap) ve tabindex="-1" (betikle odakla) kullanın.`,
    example: {
      before: `<button class="add-to-cart" tabindex="1">Sepete ekle</button>`,
      after: `<button class="add-to-cart">Sepete ekle</button>`,
    },
    effort: 'dakika',
  },
  region: {
    fix: `Sayfadaki tüm içeriği <header>, <nav>, <main>, <aside>, <footer> bölgelerinden birinin içine alın. Duyuru şeridi üst bilginin içine girebilir; çerez bildirimi gibi ayrı kutular için role="region" ve aria-label kullanın.`,
    example: {
      before: `<div class="announcement">500 TL üzeri kargo bedava</div>\n<header>...</header>`,
      after: `<header><div class="announcement">500 TL üzeri kargo bedava</div>...</header>`,
    },
    effort: 'saat',
  },
  'landmark-one-main': {
    fix: `Sayfanın ana içeriğini tek bir <main> öğesiyle sarın. Üst bilgi, menü ve alt bilgi <main> dışında kalmalı.`,
    example: {
      before: `<div id="content" class="page-content">...</div>`,
      after: `<main id="content" class="page-content">...</main>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri ana içerik kapsayıcısına tabindex="-1" verilmesini önerir; atlama linki bu öğeye odak taşır.`,
    },
    effort: 'dakika',
  },
  'page-has-heading-one': {
    fix: `Her sayfada sayfanın konusunu söyleyen bir <h1> olsun: ürün sayfasında ürün adı, kategori sayfasında kategori adı. Ana sayfada görsel tasarım izin vermiyorsa mağaza adını görsel gizli (sr-only) bir H1 olarak ekleyin. Logoyu her sayfada H1 yapmayın.`,
    example: {
      before: `<div class="product-title">Lacivert yün kaban</div>`,
      after: `<h1 class="product-title">Lacivert yün kaban</h1>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri: h1 sayfanın ana konusunu belirtmek için kullanılır.`,
    },
    effort: 'dakika',
  },
  'skip-link': {
    fix: `"İçeriğe atla" linkinin href değerindeki kimlik sayfada gerçekten var olmalı. Ana içerik öğesine bu kimliği verin; odak taşınabilmesi için öğeye tabindex="-1" ekleyin.`,
    example: {
      before: `<a class="skip-link" href="#main-content">İçeriğe atla</a> ... <main id="MainContent">`,
      after: `<a class="skip-link" href="#MainContent">İçeriğe atla</a> ... <main id="MainContent" tabindex="-1">`,
    },
    effort: 'dakika',
  },
  'landmark-unique': {
    fix: `Aynı türden birden fazla bölge varsa her birine farklı bir aria-label verin: "Ana menü", "Alt bilgi menüsü", "Sayfa içi gezinme". Ad, bölgenin ne işe yaradığını söylemeli; "menü" kelimesini tekrarlamaya gerek yok, ekran okuyucu bölge türünü zaten söyler.`,
    example: {
      before: `<nav>...</nav> ... <nav>...</nav>`,
      after: `<nav aria-label="Ana">...</nav> ... <nav aria-label="Alt bilgi">...</nav>`,
    },
    effort: 'dakika',
  },
  'landmark-no-duplicate-main': {
    fix: `Sayfada tek <main> (ya da role="main") bırakın. Hızlı bakış penceresi, sepet çekmecesi gibi bileşenlerdeki ikinci <main> öğesini <div> ya da <section> yapın.`,
    example: {
      before: `<main>...</main>\n<div class="quick-view"><main>...</main></div>`,
      after: `<main>...</main>\n<div class="quick-view" role="dialog" aria-label="Hızlı bakış"><div>...</div></div>`,
    },
    effort: 'dakika',
  },
  'landmark-no-duplicate-banner': {
    fix: `Sayfada site üst bilgisi olarak tek bir üst düzey <header> (ya da role="banner") bırakın. Mega menü, yapışkan (sticky) kopya başlık gibi ikinci üst bilgileri <div> yapın ya da role="banner" niteliğini kaldırın.`,
    example: {
      before: `<header class="site-header">...</header>\n<header class="sticky-header">...</header>`,
      after: `<header class="site-header">...</header>\n<div class="sticky-header">...</div>`,
    },
    effort: 'dakika',
  },
  'landmark-no-duplicate-contentinfo': {
    fix: `Sayfada site alt bilgisi olarak tek bir üst düzey <footer> (ya da role="contentinfo") bırakın. İkinci alt bilgiyi (ör. ödeme logoları şeridi) aynı <footer> içine alın ya da <div> yapın.`,
    example: {
      before: `<footer>...</footer>\n<footer class="payment-logos">...</footer>`,
      after: `<footer>...\n  <div class="payment-logos">...</div>\n</footer>`,
    },
    effort: 'dakika',
  },
  'landmark-banner-is-top-level': {
    fix: `Site üst bilgisini (role="banner") başka bir bölgenin (<main>, <aside>, <nav>) içinden çıkarıp sayfanın üst düzeyine taşıyın. Bir bölüm içindeki başlık alanı için role="banner" kullanmayın.`,
    example: {
      before: `<main><div role="banner">...</div>...</main>`,
      after: `<header>...</header>\n<main>...</main>`,
    },
    effort: 'dakika',
  },
  'landmark-contentinfo-is-top-level': {
    fix: `Site alt bilgisini (role="contentinfo") <main> ya da başka bir bölgenin dışına, sayfanın üst düzeyine taşıyın.`,
    example: {
      before: `<main>...<div role="contentinfo">...</div></main>`,
      after: `<main>...</main>\n<footer>...</footer>`,
    },
    effort: 'dakika',
  },
  'landmark-main-is-top-level': {
    fix: `<main> öğesini başka bir bölgenin (<header>, <aside>, <section aria-label>) içinden çıkarıp üst düzeye taşıyın.`,
    example: {
      before: `<section aria-label="Sayfa"><main>...</main></section>`,
      after: `<main>...</main>`,
    },
    effort: 'dakika',
  },
  'landmark-complementary-is-top-level': {
    fix: `role="complementary" ya da üst düzey <aside> öğesini başka bir bölgenin içine yerleştirmeyin; sayfanın üst düzeyine taşıyın. İçerik ana metnin parçasıysa (ör. ürün içindeki not kutusu) bölge rolü vermeyin, <div> kullanın.`,
    example: {
      before: `<main>...<div role="complementary" class="filters">...</div></main>`,
      after: `<aside class="filters" aria-label="Filtreler">...</aside>\n<main>...</main>`,
    },
    effort: 'dakika',
  },
  'image-redundant-alt': {
    fix: `Görselin alt metni yanındaki ya da aynı link içindeki metnin aynısı olmasın. Ürün kartında görsel ve ürün adı aynı linkteyse görsele alt="" verin ya da adın söylemediği bir şeyi yazın (ör. "arkadan görünüm").`,
    example: {
      before: `<a href="/kaban"><img src="k.jpg" alt="Lacivert yün kaban"> Lacivert yün kaban</a>`,
      after: `<a href="/kaban"><img src="k.jpg" alt=""> Lacivert yün kaban</a>`,
    },
    platformNotes: {
      shopware: `Alt metni boş galeri görsellerinde Shopware ürün adını kullanır; ürün adının hemen yanında bu tekrar yaratır.`,
      ikas: `Alt etiketler ürün başlığından otomatik üretilir; kartlardaki tekrarı önlemek için SEO bölümünden düzenleyin.`,
      ticimax: `Yeni ürünlerde alt etiket ürün adından otomatik doldurulur; kartlarda ürün adı da yazıyorsa tekrar oluşur.`,
    },
    effort: 'saat',
  },
  'aria-allowed-role': {
    fix: `Öğeye kendi türüne izin verilmeyen bir rol vermek yerine doğru öğeyi kullanın. Örneğin bir başlığa role="button" verilemez; akordeon başlığında düğmeyi başlığın içine koyun.`,
    example: {
      before: `<h3 role="button" aria-expanded="false">Kargo ve iade</h3>`,
      after: `<h3><button aria-expanded="false">Kargo ve iade</button></h3>`,
    },
    effort: 'dakika',
  },
  'presentation-role-conflict': {
    fix: `role="presentation"/"none" ya da alt="" verilmiş öğe odaklanabilir olmamalı ve aria-label gibi genel ARIA nitelikleri taşımamalı. Öğe anlam taşıyorsa süs rolünü kaldırıp düzgün bir ad verin; süsse çakışan nitelikleri silin.`,
    example: {
      before: `<img src="yaz-indirimi.jpg" role="presentation" aria-label="Yaz indirimi">`,
      after: `<img src="yaz-indirimi.jpg" alt="Yaz indirimi: tüm ürünlerde %30">`,
    },
    effort: 'dakika',
  },
  'empty-table-header': {
    fix: `<th> hücrelerine sütunun ya da satırın ne gösterdiğini yazın. Beden tablosunun sol üst köşesi gibi gerçekten boş kalması gereken hücreyi <td> yapın.`,
    example: {
      before: `<tr><th></th><th>Göğüs (cm)</th><th>Bel (cm)</th></tr>`,
      after: `<tr><th scope="col">Beden</th><th scope="col">Göğüs (cm)</th><th scope="col">Bel (cm)</th></tr>`,
    },
    effort: 'dakika',
  },
  'label-title-only': {
    fix: `Alanın adını yalnız title niteliğine bırakmayın; görünür bir <label> ekleyin. title dokunmatik ekranda ve klavyede görünmez.`,
    example: {
      before: `<input type="text" name="kupon" title="Kupon kodu">`,
      after: `<label for="kupon">Kupon kodu</label>\n<input type="text" id="kupon" name="kupon">`,
    },
    effort: 'dakika',
  },
  'form-field-multiple-labels': {
    fix: `Her form alanına tek bir <label> bağlayın. Ek açıklama (ör. "Kargo bildirimleri bu numaraya gelir") gerekiyorsa ikinci etiket yerine aria-describedby ile bağlı bir metin kullanın.`,
    example: {
      before: `<label for="tel">Telefon</label><input id="tel"><label for="tel">Kargo bildirimi için</label>`,
      after: `<label for="tel">Telefon</label><input id="tel" aria-describedby="tel-not">\n<p id="tel-not">Kargo bildirimi için</p>`,
    },
    effort: 'dakika',
  },
  'th-has-data-cells': {
    fix: `Her <th> en az bir veri hücresinin başlığı olmalı. Düzen için kullanılan tablolarda <th> yerine <td> kullanın; veri tablolarında satır/sütun başlıklarını scope="row" ya da scope="col" ile belirtin.`,
    example: {
      before: `<tr><th>Beden</th><th>S</th><th>M</th></tr>  <!-- veri satırı yok -->`,
      after: `<tr><th scope="col">Beden</th><th scope="col">S</th><th scope="col">M</th></tr>\n<tr><th scope="row">Göğüs (cm)</th><td>92</td><td>98</td></tr>`,
    },
    effort: 'dakika',
  },
  'td-headers-attr': {
    fix: `headers niteliğindeki kimlikler aynı tablodaki <th> öğelerine işaret etmeli. Basit tablolarda headers niteliğini kaldırıp scope kullanmak daha az hataya açıktır.`,
    example: {
      before: `<th id="gogus">Göğüs</th> ... <td headers="gogus-cm">98</td>`,
      after: `<th id="gogus">Göğüs</th> ... <td headers="gogus">98</td>`,
    },
    effort: 'dakika',
  },
  'p-as-heading': {
    fix: `Bölüm başı işlevi gören kalın ya da büyük yazılmış paragrafları başlık öğesiyle (<h2>, <h3>) işaretleyin; görünüşü CSS ile koruyun. Ürün açıklamalarında editörden "kalın" ile yazılan ara başlıklar sık görülür.`,
    example: {
      before: `<p><strong>Bakım talimatları</strong></p>`,
      after: `<h3>Bakım talimatları</h3>`,
    },
    effort: 'dakika',
  },

  // axe-core rule-descriptions.md'den eklenen kurallar (td-has-header deneysel olduğu için alınmadı).
  'aria-prohibited-attr': {
    fix: `aria-label ve aria-labelledby, rolü ad almayı yasaklayan öğelerde (rolsüz <div>/<span>, role="presentation", <p>) okunmaz. Metni görünür yazın ya da görsel gizli (sr-only) bir metinle verin; öğe gerçekten etkileşimliyse uygun rolü (ör. <button>) verin.`,
    example: {
      before: `<span class="badge" aria-label="Yüzde 20 indirim">%20</span>`,
      after: `<span class="badge">%20<span class="sr-only"> indirim</span></span>`,
    },
    effort: 'dakika',
  },
  'aria-hidden-body': {
    fix: `<body> öğesinden aria-hidden="true" niteliğini kaldırın; bu, sayfanın tamamını ekran okuyucudan gizler. Modal açıkken arka planı gizlemek için modal dışındaki kardeş kapsayıcılara inert verin, modalı <body>'nin doğrudan altında tutun.`,
    example: {
      before: `<body aria-hidden="true"> <div class="modal">...</div>`,
      after: `<body> <div class="page" inert>...</div> <div class="modal" role="dialog" aria-modal="true">...</div>`,
    },
    effort: 'dakika',
  },
  'meta-refresh': {
    fix: `Gecikmeli yenileme ya da yönlendirme için <meta http-equiv="refresh"> kullanmayın. Kalıcı taşımalarda sunucuda 301, geçici yönlendirmede 302 kullanın; stok/fiyat güncellemesi gerekiyorsa sayfayı yenilemek yerine ilgili alanı JavaScript ile güncelleyin.`,
    example: {
      before: `<meta http-equiv="refresh" content="5;url=/kampanya">`,
      after: `<!-- meta etiketi kaldırıldı; sunucu: 301 /eski-kampanya -> /kampanya -->`,
    },
    effort: 'dakika',
  },
  'object-alt': {
    fix: `<object> öğesine (gömülü PDF beden tablosu, katalog) aria-label ya da title ile metin karşılığı verin. Gömülü PDF yerine dosyaya doğrudan link vermek ya da tabloyu HTML olarak yazmak çoğu zaman daha iyi sonuç verir.`,
    example: {
      before: `<object data="/beden-tablosu.pdf" type="application/pdf"></object>`,
      after: `<object data="/beden-tablosu.pdf" type="application/pdf" aria-label="Beden tablosu (PDF)"></object>`,
    },
    effort: 'dakika',
  },
  'area-alt': {
    fix: `Görsel haritadaki (<map>) her <area> öğesine, tıklanınca gidilen yeri söyleyen bir alt metin verin. Kampanya banner'larını <map> ile bölmek yerine ayrı görseller ve linkler kullanmak hem mobilde hem erişilebilirlikte daha sağlamdır.`,
    example: {
      before: `<area shape="rect" coords="0,0,300,200" href="/kadin">`,
      after: `<area shape="rect" coords="0,0,300,200" href="/kadin" alt="Kadın koleksiyonu">`,
    },
    effort: 'dakika',
  },
  'aria-dialog-name': {
    fix: `role="dialog" ya da "alertdialog" verilen her pencereye aria-labelledby ile penceredeki başlığı bağlayın ya da aria-label verin. Sepet çekmecesi, hızlı bakış, bülten açılır penceresi ve çerez penceresi tipik örneklerdir.`,
    example: {
      before: `<div role="dialog" aria-modal="true"><h2>Sepetiniz</h2>...</div>`,
      after: `<div role="dialog" aria-modal="true" aria-labelledby="sepet-baslik"><h2 id="sepet-baslik">Sepetiniz</h2>...</div>`,
    },
    effort: 'dakika',
  },
  'aria-conditional-attr': {
    fix: `ARIA niteliğini yalnız rolün tanımladığı koşulda kullanın. En sık durum: yerel <input type="checkbox"> üzerine aria-checked eklemek; tarayıcı işaret durumunu zaten bildirir, çelişen aria-checked değerini kaldırın.`,
    example: {
      before: `<input type="checkbox" id="kvkk" aria-checked="true">`,
      after: `<input type="checkbox" id="kvkk">`,
    },
    effort: 'dakika',
  },
  'frame-focusable-content': {
    fix: `İçinde link, düğme ya da form alanı olan <iframe> öğelerine tabindex="-1" vermeyin; klavye kullanıcısı içeriğe hiç ulaşamaz. Ödeme formu, canlı destek ve video oynatıcı çerçevelerinde sık görülür.`,
    example: {
      before: `<iframe src="https://odeme.example/form" title="Kart bilgileri" tabindex="-1"></iframe>`,
      after: `<iframe src="https://odeme.example/form" title="Kart bilgileri"></iframe>`,
    },
    effort: 'dakika',
  },
  'no-autoplay-audio': {
    fix: `Kendiliğinden başlayan video ve ses içeriğini sessiz başlatın (muted) ya da 3 saniyeden kısa tutun; aksi hâlde sesi durdurmak için görünür bir kontrol (controls) verin. Ana sayfa arka plan videolarında muted ve playsinline birlikte kullanın.`,
    example: {
      before: `<video src="/video/sezon.mp4" autoplay loop></video>`,
      after: `<video src="/video/sezon.mp4" autoplay loop muted playsinline></video>`,
    },
    platformNotes: {
      shopify: `Shopify tema ilkeleri: otomatik oynayan video (slayt gösterisindekiler dahil) zorunluysa ses kapalı olmalı.`,
    },
    effort: 'dakika',
  },
  'summary-name': {
    fix: `<details> içindeki <summary> öğesinin okunabilir bir metni olmalı. SSS ve filtre akordeonlarında yalnız ok ikonu varsa metni ekleyin, ikonu aria-hidden="true" ile gizleyin.`,
    example: {
      before: `<details><summary><svg class="icon-plus">...</svg></summary>...</details>`,
      after: `<details><summary>Kargo ne zaman gelir? <svg class="icon-plus" aria-hidden="true">...</svg></summary>...</details>`,
    },
    effort: 'dakika',
  },
  'aria-tooltip-name': {
    fix: `role="tooltip" verilen öğenin içinde metin olmalı ya da aria-label taşımalı. İpucu, tetikleyen öğeye aria-describedby ile bağlanmalı; içerik betikle sonradan dolduruluyorsa boş hâlde DOM'da bırakmayın.`,
    example: {
      before: `<span role="tooltip" id="kargo-ipucu"></span>`,
      after: `<span role="tooltip" id="kargo-ipucu">500 TL üzeri siparişlerde kargo ücretsiz.</span>`,
    },
    effort: 'dakika',
  },
};
