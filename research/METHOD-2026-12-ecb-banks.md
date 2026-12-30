# Method: "Consumer home pages of ECB-supervised banks" (December 2026)

List: [`research/lists/2026-12-ecb-banks.txt`](lists/2026-12-ecb-banks.txt) (90 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only, 20 shards.
Run: GitHub Actions run 52755436485 (30 December 2026, 13:02 to 13:08 UTC). No retry run, nothing merged.

## Question

How do the consumer home pages of the banking groups the European Central Bank supervises directly do on the WCAG
checks that automated tools can decide, eighteen months after the European Accessibility Act (Directive (EU)
2019/882, which covers consumer banking services) started to apply on 28 June 2025?

## Sample

- Frame: part A of the ECB's list of supervised entities (cut-off date for changes in group structures 1 November
  2026, for significance decisions 30 November 2026): 112 significant entities.
  https://www.bankingsupervision.europa.eu/banking/list/html/index.en.html (file `ssm.listofsupervisedentities202612.en.xlsx`).
- No ranking by size: no primary source ranks all 112. Instead every group that offers banking to consumers in its
  country of establishment (as the ECB lists it) is included: 90 groups. 22 are left out: investment, corporate and
  custody banks, public development and municipal lenders, and groups whose consumer business sits in another
  country (ECB list numbers 5, 7, 9, 17, 18, 20, 21, 26, 29, 30, 31, 38, 40, 41, 58, 60, 63, 67, 92, 95, 96, 110).
- One URL per group, in the ECB list's order:
  - the head entity's consumer site where it serves consumers;
  - otherwise the consumer site of a credit institution the ECB lists in the same group and country (for example
    DKB for BayernLB, Frankfurter Sparkasse for Helaba, Schwäbisch Hall for DZ BANK, Gorenjska banka for AikGroup);
  - for cooperative networks with no single consumer brand, the group's own network site (Cassa Centrale Banca,
    ICCREA), and for networks of regional banks one network brand (Caisse d'Epargne for BPCE).
  Choices of this kind are judgement calls; the full list is public so they can be checked.
- No screening before the scan. URLs were checked by hand to resolve to the intended bank on 30 December 2026.
  The scanner checks robots.txt for `AccessibleOrNotBot` and records a site it may not fetch, or that refuses it.

## Scan

- Engine: this repository at the commit of the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with axe-core 4.14.0
  (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and IBM Equal Access
  (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run (mobile form factor, simulated throttling).
- Cookie banners: 37 of the 67 scanned pages showed a consent banner the scanner recognised; it dismissed 23 before
  testing, 14 stayed and were tested with the page.
- Limits per site as in the workflow defaults (axe/IBM budget 100 s, Lighthouse 100 s per run, hard kill at 300 s).
  No site hit a time limit. At most one request per second per site, no logins, no form submissions, US region IPs
  (GitHub-hosted runners).
- Stored: only aggregate metrics per site. No HTML, screenshots or page text are kept.

## Definitions

- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules are reported separately and never counted as WCAG failures.
- **WCAG 2.0 or 2.1 rule**: a violation of a rule tagged wcag2a, wcag2aa, wcag21a or wcag21aa. In this run the only
  WCAG 2.2 rule that failed was `target-size` (2.5.8).
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Results (aggregate, from summary.json)

- 90 sites: 67 scanned; 8 robots.txt disallows the home page for the bot; 14 refused the bot (HTTP 403 or a bot
  challenge); 1 home page answered HTTP 404 to the bot.
- 49 of 67 (73.1%) had at least one axe WCAG violation; all 49 serious or critical; 23 critical.
  48 of 67 (71.6%) failed at least one WCAG 2.0 or 2.1 rule; 1 failed only `target-size`. 18 had none.
- 147 rule violations on 1,241 elements; among the 49, a median of 2 rules and 14 elements.
- Lighthouse accessibility (66 measured): median 96 (lowest 61); 19 scored 100, 7 of those 19 had an axe WCAG
  violation (6 of the 7 including label-content-name-mismatch; 2 of the 7 desktop only).
- Most frequent rules (sites): label-content-name-mismatch 30, target-size 18, color-contrast 17, link-name 16,
  aria-required-children 7, image-alt 6, button-name 6, meta-viewport 5.
- IBM Equal Access confirmed at least one element on 45 of the 49. 65 of 67 pages had needs-review results
  (median 38 elements).

## Naming

Banks are private companies: posts give aggregate numbers only and do not name a bank's results. The list of
requested URLs is public; per-site results are not published.

## Caveats (must appear in the post)

- Automated testing finds only part of accessibility issues (Deque: about 57% of issues by volume). A page with zero
  automated findings is not shown to conform, and a finding is not a legal finding of non-compliance.
- Home pages only, one visit, one point in time. Online banking, forms and documents are not covered.
- 23 home pages could not be scanned with this bot; the rates cover the 67 that could.
- The choice of consumer site for groups whose head entity has none is a judgement call.
- US IPs; content and consent banners may differ by location and over time.
