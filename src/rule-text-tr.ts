/**
 * Sık görülen axe kurallarının e-posta/özet için sade Türkçe karşılıkları.
 * axe-core Türkçe yerelleştirme içermiyor (4.13); listede olmayan kural için genel metin kullanılır.
 */
export interface RuleTextTr {
  readonly title: string;
  readonly description: string;
}

export const RULE_TEXT_TR: Readonly<Record<string, RuleTextTr>> = {
  'image-alt': { title: 'Görsellerde alternatif metin yok', description: 'Ekran okuyucu kullanan ziyaretçi ürün ve kampanya görsellerinin ne olduğunu duyamıyor.' },
  'role-img-alt': { title: 'Görsel rolündeki öğelerde metin yok', description: 'Görsel olarak işaretlenmiş öğeler (ikon, SVG) ekran okuyucuya bir ad vermiyor.' },
  'svg-img-alt': { title: 'SVG görsellerde metin yok', description: 'Anlam taşıyan SVG ikonlar ekran okuyucuda adsız okunuyor.' },
  'input-image-alt': { title: 'Görsel düğmelerde metin yok', description: 'Görsel olarak çizilmiş gönder düğmelerinin ne yaptığı ekran okuyucuya söylenmiyor.' },
  'link-name': { title: 'Adı olmayan linkler', description: 'Bazı linkler (çoğunlukla ikon linkleri) ekran okuyucuda yalnızca "link" diye okunuyor; nereye gittiği anlaşılmıyor.' },
  'button-name': { title: 'Adı olmayan düğmeler', description: 'Sepete ekle, menü, kapat gibi düğmelerin bir kısmı ekran okuyucuda adsız; ziyaretçi ne işe yaradığını bilemiyor.' },
  'color-contrast': { title: 'Yetersiz renk kontrastı', description: 'Bazı metinler arka planla yeterince ayrışmıyor; az gören ve güneş altında telefon kullanan ziyaretçiler okuyamıyor.' },
  label: { title: 'Etiketsiz form alanları', description: 'Arama, e-posta, adres gibi alanların ne istediği ekran okuyucuya söylenmiyor; form doldurulamıyor.' },
  'aria-input-field-name': { title: 'Adı olmayan giriş alanları', description: 'ARIA ile oluşturulmuş giriş alanlarının (açılır liste, arama kutusu) erişilebilir adı yok.' },
  'select-name': { title: 'Etiketsiz açılır listeler', description: 'Beden, renk, adet gibi seçim kutularının ne için olduğu ekran okuyucuya söylenmiyor.' },
  'target-size': { title: 'Çok küçük dokunma hedefleri', description: 'Bazı düğme ve linkler 24×24 pikselden küçük; parmakla ya da titreyen elle isabet ettirmek zor.' },
  'nested-interactive': { title: 'İç içe etkileşimli öğeler', description: 'Bir düğme ya da linkin içinde başka bir tıklanabilir öğe var; klavye ve ekran okuyucu kullanıcısı içtekine ulaşamıyor.' },
  'scrollable-region-focusable': { title: 'Klavyeyle kaydırılamayan alanlar', description: 'Kaydırılabilir bölümler (ürün şeritleri, açılır menüler) klavyeyle odaklanıp kaydırılamıyor.' },
  'meta-viewport': { title: 'Mobilde yakınlaştırma engelli', description: 'Sayfa mobilde parmakla büyütmeyi kapatıyor; az gören ziyaretçi metni büyütemiyor.' },
  'avoid-inline-spacing': { title: 'Metin aralığı değiştirilemiyor', description: 'Satır ve harf aralığı satır içi stille kilitli; okuma güçlüğü çeken ziyaretçinin ayarları uygulanamıyor.' },
  'html-has-lang': { title: 'Sayfa dili belirtilmemiş', description: 'Ekran okuyucu sayfanın Türkçe olduğunu bilmiyor; metni yanlış dilin telaffuzuyla okuyabiliyor.' },
  'html-lang-valid': { title: 'Sayfa dili geçersiz', description: 'Sayfada belirtilen dil kodu geçersiz; ekran okuyucu doğru telaffuzu seçemiyor.' },
  'document-title': { title: 'Sayfa başlığı yok', description: 'Sekme ve ekran okuyucu sayfanın adını söyleyemiyor; ziyaretçi nerede olduğunu anlamıyor.' },
  'frame-title': { title: 'Başlıksız çerçeveler', description: 'Gömülü çerçevelerin (ödeme, harita, video) ne içerdiği ekran okuyucuya söylenmiyor.' },
  'aria-allowed-attr': { title: 'Hatalı ARIA nitelikleri', description: 'Bazı öğelerde rolüne uymayan ARIA nitelikleri var; yardımcı teknolojiler yanlış bilgi okuyabilir.' },
  'aria-required-attr': { title: 'Eksik zorunlu ARIA nitelikleri', description: 'Özel bileşenlerde (sekme, kaydırıcı) gerekli ARIA bilgisi eksik; durumları okunmuyor.' },
  'aria-required-children': { title: 'Eksik ARIA alt öğeleri', description: 'Liste, menü gibi bileşenlerin yapısı eksik; ekran okuyucu öğeleri doğru sayamıyor.' },
  'aria-required-parent': { title: 'Eksik ARIA üst öğesi', description: 'Menü öğesi, sekme gibi öğeler doğru kapsayıcının içinde değil; yapı anlaşılmıyor.' },
  'aria-valid-attr-value': { title: 'Geçersiz ARIA değerleri', description: 'ARIA niteliklerinde geçersiz değerler var; bileşen durumu yanlış okunabilir.' },
  'aria-hidden-focus': { title: 'Gizli ama odaklanabilir öğeler', description: 'Ekran okuyucudan gizlenmiş bölümlere klavye odağı gidiyor; kullanıcı "boşlukta" kalıyor.' },
  'aria-command-name': { title: 'Adı olmayan komut öğeleri', description: 'Düğme gibi davranan özel öğelerin adı yok.' },
  'aria-progressbar-name': { title: 'Adı olmayan ilerleme çubukları', description: 'İlerleme göstergelerinin neyi gösterdiği söylenmiyor.' },
  'aria-toggle-field-name': { title: 'Adı olmayan aç/kapa öğeleri', description: 'Anahtar ve onay kutusu gibi özel öğelerin adı yok.' },
  'aria-roles': { title: 'Geçersiz ARIA rolleri', description: 'Bazı öğelerde tanımsız rol kullanılmış; yardımcı teknolojiler öğeyi tanıyamıyor.' },
  'duplicate-id-aria': { title: 'Yinelenen kimlikler (ARIA)', description: 'Etiket ve açıklama bağlantıları yinelenen kimliklere işaret ediyor; yanlış metin okunabilir.' },
  list: { title: 'Hatalı liste yapısı', description: 'Liste öğeleri doğru kapsayıcıda değil; ekran okuyucu liste uzunluğunu söyleyemiyor.' },
  listitem: { title: 'Kapsayıcısız liste öğeleri', description: 'Liste öğeleri bir listenin içinde değil; yapı ekran okuyucuya aktarılmıyor.' },
  'definition-list': { title: 'Hatalı tanım listesi', description: 'Tanım listesi yapısı bozuk; terim-açıklama ilişkisi okunmuyor.' },
  'empty-heading': { title: 'Boş başlıklar', description: 'İçeriği olmayan başlıklar ekran okuyucuda sayfa haritasını bozuyor.' },
  'heading-order': { title: 'Başlık sırası atlanıyor', description: 'Başlık düzeyleri atlanıyor (ör. H2 sonra H4); sayfanın yapısı anlaşılmıyor.' },
  'link-in-text-block': { title: 'Metinden ayırt edilemeyen linkler', description: 'Paragraf içindeki linkler yalnız renkle ayrılıyor; renk körü ziyaretçi linki fark etmiyor.' },
  'autocomplete-valid': { title: 'Hatalı otomatik doldurma', description: 'Ad, adres, telefon alanlarında otomatik doldurma bilgisi hatalı; form doldurmak zorlaşıyor.' },
  'valid-lang': { title: 'Geçersiz dil kodu', description: 'Sayfanın bir bölümünde geçersiz dil kodu var; telaffuz bozulabilir.' },
  'video-caption': { title: 'Altyazısız videolar', description: 'Videolarda altyazı yok; işitme engelli ziyaretçi içeriği takip edemiyor.' },
  bypass: { title: 'İçeriğe atlama yolu yok', description: 'Klavye kullanıcısı her sayfada menüyü baştan geçmek zorunda; "içeriğe atla" bağlantısı ya da başlık yapısı yok.' },
  tabindex: { title: 'Pozitif tabindex', description: 'Klavye sırası elle değiştirilmiş; Tab tuşu öğeleri beklenmedik sırayla geziyor.' },
  // En iyi uygulama (best-practice) kuralları: raporda ayrı sayılır, skora girmez.
  region: { title: 'Bölge dışında kalan içerik', description: 'Bazı içerikler başlık, ana içerik, alt bilgi gibi bölgelerin dışında; ekran okuyucu kullanıcısı bölgeler arasında atlarken bu içeriği kaçırıyor.' },
  'landmark-one-main': { title: 'Ana içerik bölgesi yok', description: 'Sayfada "ana içerik" (main) bölgesi tanımlı değil; ekran okuyucu kullanıcısı doğrudan içeriğe atlayamıyor.' },
  'page-has-heading-one': { title: 'Sayfada ana başlık (H1) yok', description: 'Sayfanın konusunu söyleyen birinci düzey başlık yok; ekran okuyucu kullanıcısı sayfanın ne olduğunu başlıktan anlayamıyor.' },
  'skip-link': { title: 'Çalışmayan "içeriğe atla" linki', description: '"İçeriğe atla" linki sayfada olmayan bir hedefe gidiyor; klavye kullanıcısı menüyü yine baştan geçmek zorunda.' },
  'landmark-unique': { title: 'Ayırt edilemeyen bölgeler', description: 'Aynı türden birden fazla bölge (ör. iki gezinme menüsü) aynı adla ya da adsız; ekran okuyucu kullanıcısı hangisinde olduğunu bilemiyor.' },
  'landmark-no-duplicate-main': { title: 'Birden fazla ana içerik bölgesi', description: 'Sayfada birden fazla "main" bölgesi var; içeriğe atlama hangi bölgeye gideceğini şaşırıyor.' },
  'landmark-no-duplicate-banner': { title: 'Birden fazla üst bilgi bölgesi', description: 'Sayfada birden fazla site üst bilgisi (banner) var; sayfa yapısı karışık okunuyor.' },
  'landmark-no-duplicate-contentinfo': { title: 'Birden fazla alt bilgi bölgesi', description: 'Sayfada birden fazla site alt bilgisi var; sayfa yapısı karışık okunuyor.' },
  'landmark-banner-is-top-level': { title: 'İç içe üst bilgi bölgesi', description: 'Site üst bilgisi başka bir bölgenin içinde; ekran okuyucu sayfa yapısını yanlış aktarıyor.' },
  'landmark-contentinfo-is-top-level': { title: 'İç içe alt bilgi bölgesi', description: 'Site alt bilgisi başka bir bölgenin içinde; ekran okuyucu sayfa yapısını yanlış aktarıyor.' },
  'landmark-main-is-top-level': { title: 'İç içe ana içerik bölgesi', description: 'Ana içerik bölgesi başka bir bölgenin içinde; içeriğe atlama beklendiği gibi çalışmıyor.' },
  'landmark-complementary-is-top-level': { title: 'İç içe yan içerik bölgesi', description: 'Yan içerik (aside) başka bir bölgenin içinde; sayfa yapısı yanlış aktarılıyor.' },
  'image-redundant-alt': { title: 'Tekrarlanan görsel metni', description: 'Görselin alternatif metni yanındaki metnin aynısı; ekran okuyucu aynı şeyi iki kez okuyor.' },
  'aria-allowed-role': { title: 'Öğeye uymayan ARIA rolü', description: 'Bazı öğelere kendi türüne uymayan rol verilmiş; yardımcı teknolojiler öğeyi yanlış tanıtabiliyor.' },
  'presentation-role-conflict': { title: 'Çelişkili "süs" rolü', description: 'Süs olarak işaretlenen öğe odaklanabilir ya da ARIA bilgisi taşıyor; ekran okuyucu yine de okuyor.' },
  'empty-table-header': { title: 'Boş tablo başlıkları', description: 'Tablo başlık hücreleri boş; sütunun ne gösterdiği ekran okuyucuya söylenmiyor.' },
  'label-title-only': { title: 'Yalnız ipucu metniyle etiketlenmiş alanlar', description: 'Form alanının adı yalnız fareyle üzerine gelince çıkan ipucunda; görünür etiket yok.' },
  // Sık "incelenmeli" (incomplete) dönen kurallar.
  'form-field-multiple-labels': { title: 'Birden fazla etiketli form alanı', description: 'Aynı form alanına birden fazla etiket bağlı; ekran okuyucu hangisini okuyacağını tutarsız seçebiliyor.' },
  'th-has-data-cells': { title: 'Veri hücresi olmayan tablo başlıkları', description: 'Tablo başlık hücreleri bir veri hücresine bağlanmıyor; tablo ekran okuyucuda anlamsız okunabilir.' },
  'td-headers-attr': { title: 'Hatalı tablo başlık bağlantısı', description: 'Tablo hücreleri var olmayan başlık hücrelerine işaret ediyor; hücre okunurken başlığı söylenmiyor.' },
  'p-as-heading': { title: 'Başlık gibi görünen paragraflar', description: 'Kalın/büyük yazılmış paragraflar başlık gibi görünüyor ama başlık olarak işaretlenmemiş; sayfa haritasında yok.' },
  // axe-core rule-descriptions.md'den eklenen kurallar (td-has-header deneysel olduğu için alınmadı).
  'aria-prohibited-attr': { title: 'Okunmayan ARIA etiketleri', description: 'Bazı öğelere verilen ARIA adı (aria-label) bu öğe türünde yasak; ekran okuyucu bu metni okumuyor ya da tutarsız okuyor.' },
  'aria-hidden-body': { title: 'Sayfanın tamamı gizlenmiş', description: 'Sayfa gövdesi ekran okuyucudan gizlenmiş; ekran okuyucu kullanan ziyaretçi sayfadaki hiçbir şeye ulaşamıyor.' },
  'meta-refresh': { title: 'Kendiliğinden yenilenen sayfa', description: 'Sayfa belirli bir süre sonra kendiliğinden yenileniyor ya da başka sayfaya gidiyor; okumasını bitiremeyen ziyaretçi yerini kaybediyor.' },
  'object-alt': { title: 'Metinsiz gömülü içerik', description: 'Gömülü içeriklerin (PDF, eklenti) ne olduğu ekran okuyucuya söylenmiyor.' },
  'area-alt': { title: 'Görsel harita alanlarında metin yok', description: 'Tıklanabilir bölgelere ayrılmış görsellerde (kampanya banner\'ı gibi) bölgelerin nereye gittiği ekran okuyucuya söylenmiyor.' },
  'aria-dialog-name': { title: 'Adı olmayan pencereler', description: 'Açılır pencerelerin (sepet, hızlı bakış, bülten) adı yok; ekran okuyucu kullanıcısı hangi pencerenin açıldığını bilemiyor.' },
  'aria-conditional-attr': { title: 'Çelişen ARIA bilgisi', description: 'Bazı öğelerde ARIA nitelikleri öğenin kendi durumuyla çelişiyor (ör. onay kutusu); ekran okuyucu yanlış durumu okuyabilir.' },
  'frame-focusable-content': { title: 'Klavyeyle ulaşılamayan çerçeveler', description: 'Link ya da form içeren gömülü çerçeveler klavye sırasından çıkarılmış; klavye kullanıcısı ödeme ya da destek formuna ulaşamıyor.' },
  'no-autoplay-audio': { title: 'Kendiliğinden başlayan ses', description: 'Video ya da ses kendiliğinden sesli başlıyor ve durdurma düğmesi yok; ekran okuyucunun sesi bastırılıyor.' },
  'summary-name': { title: 'Adı olmayan açılır bölümler', description: 'SSS ve filtre gibi açılır bölümlerin başlığı boş; ekran okuyucu kullanıcısı bölümün ne içerdiğini bilemiyor.' },
  'aria-tooltip-name': { title: 'Boş ipucu kutuları', description: 'İpucu (tooltip) olarak işaretlenmiş öğelerde metin yok; ekran okuyucu bir şey okumuyor.' },
};

/**
 * IBM Equal Access kurallarının Türkçe metinleri; anahtar IBM'in özgün kural kimliği (ör. input_label_exists).
 * Arda dolduracak: eksikler `pnpm ibm:missing-text` (MISSING_TEXT_IBM, src/ibm-missing-text.ts).
 * Metni olmayan IBM kuralında başlık = IBM'in İngilizce kural mesajı + " (IBM)", açıklama boş.
 */
export const RULE_TEXT_TR_IBM: Readonly<Record<string, RuleTextTr>> = {};

export const IBM_TITLE_SUFFIX = ' (IBM)';

export function ibmRuleTextTr(ibmRuleId: string, messageEn: string): RuleTextTr {
  return RULE_TEXT_TR_IBM[ibmRuleId] ?? { title: `${messageEn}${IBM_TITLE_SUFFIX}`, description: '' };
}

/** Bulgunun Türkçe metni: IBM'e özgü bulguda IBM tablosu, diğerlerinde axe tablosu. */
export function findingTextTr(f: { readonly ruleId: string; readonly engineRuleId: string; readonly engines: readonly string[]; readonly help: string }): RuleTextTr {
  const ibmOnly = f.engines.length === 1 && f.engines[0] === 'ibm';
  return ibmOnly ? ibmRuleTextTr(f.engineRuleId, f.help) : ruleTextTr(f.ruleId, f.help);
}

export function ruleTextTr(ruleId: string, helpEn: string): RuleTextTr {
  return (
    RULE_TEXT_TR[ruleId] ?? {
      title: `Otomatik kural ihlali: ${ruleId}`,
      description: `axe-core kuralı (özgün İngilizce açıklama): ${helpEn}`,
    }
  );
}

/** Erişilebilirlik beyanı denetiminin durumu (accessibility-statement.ts). */
export type StatementStatus = 'pass' | 'missing' | 'unreachable' | 'not-checked';

/**
 * EAA (AB 2019/882) Ek V / BFSG §14 + BFSGV belgelendirme yükümlülüğü: erişilebilirlik beyanı linki.
 * WCAG bulgusu değildir, skora girmez; TR + EN metin rapor ve web için.
 */
export const ACCESSIBILITY_STATEMENT_TEXT: Readonly<Record<StatementStatus, { readonly tr: RuleTextTr; readonly en: RuleTextTr }>> = {
  pass: {
    tr: { title: 'Erişilebilirlik beyanı linki var', description: 'Ana sayfada erişilebilirlik beyanına (Erklärung zur Barrierefreiheit) link bulundu. Bu bir EAA/BFSG belgelendirme gereğidir, WCAG ölçütü değildir; beyanın içeriği otomatik denetlenmez.' },
    en: { title: 'Accessibility statement is linked', description: 'The home page links to an accessibility statement. This is an EAA/BFSG documentation requirement, not a WCAG criterion; the statement content is not checked automatically.' },
  },
  missing: {
    tr: { title: 'Erişilebilirlik beyanı linki bulunamadı', description: 'Ana sayfada erişilebilirlik beyanına link bulunamadı. AB Erişilebilirlik Yasası (EAA Ek V) ve Almanya BFSG §14/BFSGV, hizmet sağlayıcıların hizmetin erişilebilirlik gereklerini nasıl karşıladığını yayımlamasını ister; beyan genellikle alt bilgide (footer) linklenir. Bu bir WCAG ihlali değildir ve skoru etkilemez.' },
    en: { title: 'No accessibility statement link found', description: 'No link to an accessibility statement was found on the home page. The European Accessibility Act (EAA Annex V) and Germany\'s BFSG §14/BFSGV require service providers to publish how the service meets accessibility requirements; it is usually linked in the footer. This is not a WCAG failure and does not affect the score.' },
  },
  unreachable: {
    tr: { title: 'Erişilebilirlik beyanı linki açılmıyor', description: 'Ana sayfada erişilebilirlik beyanı linki var ama sayfa açılmadı (hata yanıtı ya da bağlantı hatası). EAA/BFSG belgelendirme gereği; WCAG ihlali değildir ve skoru etkilemez.' },
    en: { title: 'Accessibility statement link is unreachable', description: 'The home page links to an accessibility statement, but the page could not be loaded (error response or connection failure). EAA/BFSG documentation requirement; not a WCAG failure and does not affect the score.' },
  },
  'not-checked': {
    tr: { title: 'Erişilebilirlik beyanı denetlenmedi', description: 'Ana sayfa taranamadığı için erişilebilirlik beyanı linki aranamadı.' },
    en: { title: 'Accessibility statement not checked', description: 'The home page could not be scanned, so the accessibility statement link was not checked.' },
  },
};

export const IMPACT_LABEL_TR ={ critical: 'kritik', serious: 'ciddi', moderate: 'orta', minor: 'düşük' } as const;
