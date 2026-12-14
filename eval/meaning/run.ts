import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { claudeClient } from '../../src/meaning/auth.js';
import { collectEvidence } from '../../src/meaning/collect.js';
import { judge } from '../../src/meaning/judge.js';

/**
 * Anlam kontrolünün ölçümü: cevabı bilinen sayfalarda kaçını bulur, kaç yanlış alarm verir, kaça mal olur.
 * Kullanım: tsx eval/meaning/run.ts [--runs 3] [--models claude-haiku-5-5:medium,...] [--collect] [--dump dizin] [url ...]
 */

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  hatali: ['alt #alt-yanlis', 'alt #alt-dolgu', 'alt #alt-dosya', 'alt #alt-eksik', 'link #link-bos', 'text #metin-agir', 'message #mesaj-kod', 'order *'],
  tuzak: ['trap *'],
  temiz: [],
  english: ['alt #alt-yanlis', 'link #link-bos'],
};
const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => args[args.indexOf(`--${name}`) + 1 || -1] ?? fallback;
const runs = args.includes('--runs') ? Number(opt('runs', '3')) : 3;
const models = (args.includes('--models') ? opt('models', '') : 'claude-haiku-5-5:medium').split(',');
const urls = args.filter((a) => a.startsWith('http'));

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pages');
const server = createServer((req, res) => {
  const name = path.basename(new URL(req.url ?? '/', 'http://x').pathname);
  readFile(path.join(dir, name)).then(
    (b) => res.writeHead(200, { 'content-type': name.endsWith('.html') ? 'text/html' : 'image/webp' }).end(b),
    () => res.writeHead(404).end(),
  );
});
await new Promise<void>((ok) => server.listen(4310, ok));
const browser = await chromium.launch();
const pages = await Promise.all(
  [...Object.keys(EXPECTED).map((n) => ({ name: n, url: `http://localhost:4310/${n}.html` })), ...urls.map((u) => ({ name: u, url: u }))].map(async (p) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(p.url, { waitUntil: 'load', timeout: 45_000 });
    await page.waitForTimeout(1_000);
    const started = Date.now();
    const evidence = await collectEvidence(page);
    console.log(`${p.name}: ${evidence.images.length} görsel, ${evidence.links.length} bağlantı, ${evidence.texts.length} metin, ${evidence.messages.length} mesaj, ${evidence.focus.length} durak, tuzak ${evidence.trap?.selector ?? 'yok'}, ${Date.now() - started} ms`);
    if (args.includes('--dump')) {
      await mkdir(opt('dump', ''), { recursive: true });
      for (const i of evidence.images) await writeFile(path.join(opt('dump', ''), `${new URL(p.url).host.replace(/\W/g, '-')}-${path.basename(new URL(p.url).pathname)}-${i.id}.jpg`), i.jpeg);
    }
    return { ...p, evidence };
  }),
);
await browser.close();
server.close();
if (args.includes('--collect')) process.exit(0);

const client = await claudeClient();
if (!client) throw new Error('Claude erişimi yok (ANTHROPIC_API_KEY ya da Actions kimliği).');
const hits = (want: string, got: readonly string[]): boolean => got.some((g) => (want.endsWith('*') ? g.startsWith(want.slice(0, -1)) : g === want));
for (const m of models) {
  const [model = '', effort = 'medium'] = m.split(':');
  let [found, expected, wrong, total, spent, calls, ms] = [0, 0, 0, 0, 0, 0, 0];
  const missed = new Map<string, number>();
  for (let r = 0; r < runs; r += 1) {
    for (const p of pages) {
      const started = Date.now();
      const review = await judge(p.evidence, { client, model, effort: effort as 'low' | 'medium' | 'high' });
      ms += Date.now() - started;
      calls += 1;
      spent += review.costUsd;
      if (review.status !== 'complete') console.log(`  ! ${p.name}: ${review.status} ${review.note}`);
      const got = review.items.map((i) => `${i.kind} ${i.selector}`);
      const want = EXPECTED[p.name];
      if (!want || r === 0) for (const i of review.items) console.log(`  [${m}] ${p.name.slice(0, 40)} ${i.kind} ${i.selector.slice(0, 50)} | ${i.evidence.slice(0, 60)} | ${i.problemTr} -> ${i.fixTr}`);
      if (!want) continue;
      expected += want.length;
      for (const w of want) {
        if (hits(w, got)) found += 1;
        else missed.set(`${p.name} ${w}`, (missed.get(`${p.name} ${w}`) ?? 0) + 1);
      }
      const extra = got.filter((g) => !want.some((w) => hits(w, [g])));
      wrong += extra.length;
      total += got.length;
      if (extra.length > 0) console.log(`  yanlış alarm ${p.name}: ${extra.join(', ')}`);
    }
  }
  console.log(`SONUÇ ${m}: bulunan ${found}/${expected}, yanlış alarm ${wrong}/${total}, sayfa başına $${(spent / calls).toFixed(5)}, ${Math.round(ms / calls / 100) / 10} sn, toplam $${spent.toFixed(4)}; kaçan: ${[...missed].map(([k, n]) => `${k} x${n}`).join('; ') || 'yok'}`);
}
