# Method: "Demo stores of the free Shopify themes" (January 2027)

List: [`research/lists/2027-01-shopify-free-themes.txt`](lists/2027-01-shopify-free-themes.txt) (24 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only, 24 shards.
Run: GitHub Actions run 53298150299 (2 January 2027, 12:35 to 12:38 UTC). No retry run, nothing merged.

## Question

How do the demo stores of the free themes in the Shopify Theme Store do on the WCAG checks that automated tools can
decide? The Theme Store requires a minimum average Lighthouse accessibility score of 90 across a theme's product,
collection and home page, on desktop and mobile
(https://shopify.dev/docs/storefronts/themes/store/requirements, read 2 January 2027). What does a page that clears a
score like that still fail?

## Sample

- Frame: the free themes in the Shopify Theme Store, https://themes.shopify.com/themes?price%5B%5D=free
  (read 2 January 2027): 24 themes, all published by Shopify.
- One demo store per theme: the "View demo store" link on the page of the theme's default preset
  (https://themes.shopify.com/themes/<theme>/presets/<theme>). Other presets were not scanned.
- Each URL requested as listed, redirects followed. No screening before the scan.
- The scanner checks robots.txt for `AccessibleOrNotBot`. All 24 home pages were allowed and all 24 were scanned.

## Scan

- Engine: this repository at the commit of the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with axe-core 4.14.0
  (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and IBM Equal Access
  (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run (mobile form factor, simulated throttling).
- Cookie banners: none of the 24 pages showed a consent banner the scanner recognised.
- Limits per site as in the workflow defaults (axe/IBM budget 100 s, Lighthouse 100 s per run, hard kill at 300 s).
  No site hit a time limit. At most one request per second per site, no logins, no searches, no form submissions,
  no cart actions, US region IPs (GitHub-hosted runners).
- Stored: only aggregate metrics per site. No HTML, screenshots or page text are kept.

## Definitions

- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules are reported separately and never counted as WCAG failures.
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Results (aggregate, from summary.json)

- 24 sites: 24 scanned.
- 17 of 24 had at least one axe WCAG violation, all serious or critical; 6 had a critical one. All 17 had a violation
  in the mobile view. 7 had none.
- 29 rule violations on 284 elements; median per page 1 rule and 5 elements (2 rules and 11 elements among the 17).
- Most frequent rules (sites): color-contrast 9, aria-hidden-focus 6, image-alt 6, scrollable-region-focusable 6,
  link-name 1, target-size 1.
- Lighthouse accessibility (24 measured, mobile home page): median 97, lowest 86; 10 scored 100, 12 scored 90 to 99,
  2 scored below 90. 4 of the 10 pages that scored 100 had an axe WCAG violation, in each case
  scrollable-region-focusable, a rule Lighthouse 13.5.0 switches off in its axe-core configuration
  (core/gather/gatherers/accessibility.js).
- IBM Equal Access confirmed at least one element on 12 of the 17. 22 of 24 pages had needs-review results
  (median 10.5 elements across all 24).

## Naming

The themes are products of one private company (Shopify), so posts give aggregate numbers only and do not name a
theme's results. The list of requested URLs is public; per-site results are not published.

## Caveats (must appear in the post)

- A demo store is a theme plus demo content and settings chosen by its publisher. Some failures (for example image
  alt text and colour choices) can come from that content or those settings rather than from the theme code, and a
  store built on the theme will have different content.
- Home page only, mobile Lighthouse only: the Theme Store requirement averages product, collection and home pages on
  desktop and mobile, so this run cannot say whether any theme meets it.
- Automated testing finds only part of accessibility issues (Deque: about 57% of issues by volume). A page with zero
  automated findings is not shown to conform.
- One visit, one point in time; default preset only.
- US IPs; content may differ by location and over time.
