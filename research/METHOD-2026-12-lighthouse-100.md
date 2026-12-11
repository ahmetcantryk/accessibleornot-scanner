# Method: "Lighthouse said 100. We ran a full scan on those pages" (December 2026)

List: [`research/lists/2026-12-lighthouse-100.txt`](lists/2026-12-lighthouse-100.txt) (300 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only.

## Question

Among popular home pages that score 100 in the Lighthouse accessibility category, how many still have WCAG
failures that axe-core (and IBM Equal Access as a second engine) detect automatically, and which ones?

## Sample

1. **Source.** Tranco list `8PNVV` (https://tranco-list.eu/list/8PNVV), daily list created 2026-12-10,
   covering 2026-11-11 to 2026-12-10, providers CrUX, Farsight, Majestic, Cloudflare Radar, Umbrella,
   Dowdall combination, pay-level domains. Downloaded 2026-12-11 (1,000,000 rows,
   SHA-256 `8c81ab596f88ae5e650ed01f37afd64957d7497fe0e3c4001149317bbcf55059`).
2. **Frame.** The top 10,000 rows ("popular sites").
3. **Category exclusions before any request.**
   - StevenBlack unified hosts, `alternates/gambling-porn` variant (2026-12-09, 170,990 domains;
     adware/malware base list + gambling + porn), matched on the domain and its parent domains: 605 domains.
   - Domain keyword heuristic (adult, gambling, piracy terms; see `research/scripts/list-filters.ts`): 293 domains.
   - Manual exclusions after reviewing an earlier draft sample
     ([`2026-12-lighthouse-100.exclude.txt`](lists/2026-12-lighthouse-100.exclude.txt): adult, gambling,
     piracy, malware): 19 domains.
4. **Reproducible order.** The remaining domains are sorted by `SHA-256("aon-2026-12-lighthouse-100:" + domain)`.
5. **Screening, in that order, until 300 sites qualified** (`research/scripts/build-list.ts`, run 2026-12-11).
   At most three requests per site, with the scanner's bot user agent `AccessibleOrNotBot/0.1`:
   - `robots.txt` must allow `/` for `AccessibleOrNotBot` (RFC 9309: 4xx = no rules; 5xx or network error = disallowed),
     also on the origin the home page redirects to;
   - `https://<domain>/` must answer 200 with HTML after redirects, stay on HTTPS, and not land on a login page;
   - language must be English or one of the 24 EU official languages: `<html lang>` first, then the
     `Content-Language` header, then `og:locale`, then (only for English) a stop-word heuristic on visible text,
     so pages without a `lang` attribute are not dropped for the very defect we measure;
   - page title must not match an adult/gambling pattern;
   - one site per brand (`google.com` and `google.de` count once).
   The screening is time-dependent (sites change, block or go down), so the committed list is the frozen sample;
   rerunning the script later will not reproduce it exactly. Screened 792 domains; rejected: robots.txt disallow or host unreachable over HTTPS 242, non-200 status 108 (403: 90), language outside EN/EU 101, bot challenge / block / parked page 7, tiny or non-HTML body 16, fetch error 6, login page 2, redirect to HTTP 1, adult/gambling title 2, duplicate brand 3; 4 more qualified after the quota filled in the last batch.
6. **Result.** 300 home pages, Tranco rank 28 to 9,931 (median 5,678). Language by declared or detected language:
   English 241 (15 of them without a `lang` attribute, detected from Content-Language or text), French 12, German 11, Spanish 6, Italian 5, Portuguese 5, Czech 3, Polish 3, Croatian 3, Dutch 2, Swedish 2, Romanian 2, Slovak, Finnish, Hungarian, Estonian, Latvian 1 each.

Bias to state in the post: the frame over-represents English-language and technology sites, and sites that answer
bots (403 and robots.txt refusals were dropped, so bot-protected sites are under-represented).
Tranco ranks registrable domains, so some entries are infrastructure or ad-tech domains whose home page is a
marketing page.

## Scan

- Engine: this repository at the commit recorded in the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with
  axe-core 4.14.0 (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and
  IBM Equal Access (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run on the home page
  (mobile form factor, simulated throttling, categories performance / accessibility / best-practices / SEO).
  Lighthouse 13.5 bundles the same axe-core version (4.14.0), so differences are about rule selection,
  weighting, viewport and timing, not engine versions.
- Images and media are not downloaded during the axe/IBM pass (alt text is read from the DOM); Lighthouse loads them.
- Cookie banners: before the axe/IBM pass the scanner tries "reject" on known consent banners and falls back to
  "accept" (session only); the result is recorded per site (`consent_banner`). Lighthouse runs in a fresh tab as a
  first-time visitor, so it may audit the page with the banner still open.
- Limits per site: axe/IBM budget 100 s, Lighthouse budget 110 s (100 s per run), page load 30 s, hard process kill at 300 s.
  At most one request per second per site, robots.txt re-checked by the scanner, no logins, no form submissions,
  one site at a time per runner, 20 runners in parallel (GitHub-hosted, US region IPs).
- Runs: a pilot (GitHub Actions run 48695831463, 45 s Lighthouse cap) was discarded. The base run is 48698806705
  (all 300 sites). In both, the same 46 heavy home pages never produced a Lighthouse result: the scanner let
  Lighthouse wait for network quiet for almost the whole cap, so pages whose network never goes quiet (ads, long
  polling) always ran out of time. Fixed in `src/lighthouse.ts` (load wait = half the cap, at most 45 s). Those 46,
  plus 2 `NO_FCP` results and the 12 sites not scanned, were rescanned once with the fix
  ([`2026-12-lighthouse-100-retry.txt`](lists/2026-12-lighthouse-100-retry.txt)) and merged per site: the better record
  wins (scanned over not scanned, Lighthouse measured over not measured) and a record is always taken whole from one
  visit, so axe, IBM and Lighthouse numbers for a site come from the same visit. Run URLs: `summary.json` `runUrl`.
- Stored: only aggregate metrics per site (violation counts by impact, rule ids, needs-review counts, IBM
  confirmation counts, Lighthouse scores, LCP/CLS/TBT). No HTML, screenshots or page text are kept.

## Definitions

- **Lighthouse 100**: the accessibility category score of the single Lighthouse run equals 100.
- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules (e.g. `region`, `landmark-one-main`) are reported separately and never counted as WCAG failures.
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
  IBM-only findings are reported separately (second engine, not calibrated).
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Caveats (must appear in the post)

- Automated testing finds only part of accessibility issues: Deque's own study puts it at about 57% of issues by
  volume, and fewer success criteria can be fully decided automatically. A page with zero automated findings is not
  "accessible", and a page with findings is not "inaccessible" for every user.
- Lighthouse's accessibility score is a weighted subset of axe-core rules; its manual audits never count toward
  the score. A 100 means "no weighted automated audit failed on this run", which Lighthouse itself documents.
- One run per site, at one point in time; pages change, A/B tests and geo-targeted content (US runner IPs) vary.
- Home page only, so templates deeper in a site (forms, checkout, articles) are not covered.
- Sites that blocked the bot, timed out or errored are listed with their status and excluded from the rate
  denominators; the run summary gives the counts.
