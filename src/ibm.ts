import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import { IBM_POLICY } from './ibm-rules.js';

/**
 * IBM Equal Access (ace.js) sayfa içi çalıştırma: axe ile aynı sayfa ve görünümde, axe'den SONRA.
 * Enjeksiyon: CDP evaluate (injectAce). Yalnız VIOLATION + FAIL sonuçları döner.
 */

const require = createRequire(import.meta.url);
/** Tek dosya, bağımlılıksız (~685 KB); süreç başına bir kez okunur. */
let aceSource: string | null = null;
const loadAceSource = (): string => (aceSource ??= readFileSync(require.resolve('accessibility-checker-engine/ace.js'), 'utf8'));

/** Sayfa başına en çok bu kadar IBM sonucu Node'a taşınır (dev sayfalarda kontrast binlerce olabilir). */
export const MAX_IBM_ISSUES = 1000;
const SNIPPET_MAX = 200;
const MESSAGE_MAX = 300;

export interface IbmIssue {
  readonly ruleId: string;
  readonly reasonId: string;
  /** IBM'in XPath'i (/html[1]/body[1]/...). */
  readonly xpath: string;
  /** Benzersiz id varsa #id, yoksa XPath (axe hedefleriyle ve fixture manifestiyle karşılaştırılabilsin). */
  readonly selector: string;
  readonly snippet: string;
  readonly message: string;
}

export interface IbmPageResult {
  readonly issues: readonly IbmIssue[];
  /** Kesilmeden önceki VIOLATION + FAIL sayısı. */
  readonly total: number;
}

const hasChecker = (page: Page): Promise<boolean> => page.evaluate("typeof window.ace === 'object' && window.ace !== null && typeof window.ace.Checker === 'function'") as Promise<boolean>;

/**
 * ace.js'i sayfaya enjekte eder. @axe-core/playwright'ın axe için yaptığı gibi kaynak dize olarak CDP evaluate ile koşar:
 * site CSP'sine takılmaz, DOM'a <script> eklemez. addScriptTag({content}) CSP'li sitede "Executing inline script violates
 * ... Content Security Policy" hatası verir (2026-10-08, script-src 'none' sayfada denendi) ve tarayıcı sitenin CSP rapor
 * ucuna ihlal raporu gönderebilir.
 * Site kendi window.ace'ini (Ace editörü) tanımlamışsa üzerine yazılır; tarama o sayfada son iştir.
 */
async function injectAce(page: Page): Promise<void> {
  if (await hasChecker(page)) return;
  await page.evaluate(`${loadAceSource()}\n;window.ace = ace;`);
  if (!(await hasChecker(page))) throw new Error('IBM ace.js enjekte edilemedi');
}

/**
 * Sayfa içi betikler düz JS dizesi olarak tutulur: tsx/esbuild "keepNames" dönüşümü fonksiyon gövdesine __name çağrısı
 * ekliyor ve tarayıcıda tanımsız kalıyor (page.evaluate'e verilen TS fonksiyonu içinde adlandırılmış yardımcı kullanılamaz).
 */
const IBM_CHECK_SCRIPT = `async ({ policy, max, snippetMax, messageMax }) => {
  const report = await new window.ace.Checker().check(document, [policy]);
  const failing = report.results.filter((r) => r.value[0] === 'VIOLATION' && r.value[1] === 'FAIL');
  const selectorFor = (xpath) => {
    try {
      const node = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      if (node instanceof Element && node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1) return '#' + CSS.escape(node.id);
    } catch (e) {
      // Gölge DOM / çerçeve yolları document.evaluate ile çözülmez; XPath kalır.
    }
    return xpath;
  };
  const issues = failing.slice(0, max).map((r) => {
    const xpath = (r.path && r.path.dom) || '';
    return {
      ruleId: r.ruleId,
      reasonId: String(r.reasonId == null ? '' : r.reasonId),
      xpath,
      selector: xpath ? selectorFor(xpath) : '',
      snippet: (r.snippet || '').slice(0, snippetMax),
      message: (r.message || '').slice(0, messageMax),
    };
  });
  return { issues, total: failing.length };
}`;

const XPATH_SCRIPT = `(list) => {
  const xpathOf = (el) => {
    const parts = [];
    for (let cur = el; cur; cur = cur.parentElement) {
      const tag = cur.nodeName.toLowerCase();
      let index = 1;
      for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.nodeName.toLowerCase() === tag) index += 1;
      parts.unshift(tag + '[' + index + ']');
    }
    return '/' + parts.join('/');
  };
  return list.map((target) => {
    if (target.length !== 1 || !target[0]) return null;
    try {
      const el = document.querySelector(target[0]);
      return el ? xpathOf(el) : null;
    } catch (e) {
      return null;
    }
  });
}`;

/** Dize betiği argümanla çağırır (Playwright dize ifadesini olduğu gibi değerlendirir). */
const call = <T>(page: Page, script: string, arg: unknown): Promise<T> => page.evaluate(`(${script})(${JSON.stringify(arg)})`) as Promise<T>;

/** IBM denetimini koşar; sayfada XPath -> seçici çözümlemesini de yapar. */
export async function runIbm(page: Page): Promise<IbmPageResult> {
  await injectAce(page);
  return call<IbmPageResult>(page, IBM_CHECK_SCRIPT, { policy: IBM_POLICY, max: MAX_IBM_ISSUES, snippetMax: SNIPPET_MAX, messageMax: MESSAGE_MAX });
}

/**
 * axe hedeflerini (CSS seçici zinciri) IBM ile aynı biçimde XPath'e çevirir: /html[1]/body[1]/div[2].
 * Tek parçalı hedef çözülür; gölge DOM / çerçeve (çok parçalı) hedefler ve bulunamayanlar null (birleştirilmez).
 */
export async function resolveAxeXPaths(page: Page, targets: readonly (readonly string[])[]): Promise<(string | null)[]> {
  if (targets.length === 0) return [];
  return call<(string | null)[]>(page, XPATH_SCRIPT, targets);
}
