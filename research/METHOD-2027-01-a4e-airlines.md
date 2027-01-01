# Method: "Home pages of A4E member airlines" (January 2027)

List: [`research/lists/2027-01-a4e-airlines.txt`](lists/2027-01-a4e-airlines.txt) (19 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only, 19 shards.
Run: GitHub Actions run 53098590940 (1 January 2027, 06:08 to 06:11 UTC). No retry run, nothing merged.

## Question

How do the home pages of large European airlines do on the WCAG checks that automated tools can decide, eighteen
months after the European Accessibility Act (Directive (EU) 2019/882, which covers the websites of air passenger
transport services) started to apply on 28 June 2025? And how many of them can an identified, robots.txt-respecting
bot reach at all?

## Sample

- Frame: the airline groups Airlines for Europe (A4E) lists as members, https://www.a4e.eu/about/our-members
  (read 1 January 2027): 15 airline groups. Cargolux carries only cargo and is left out: 14 passenger groups.
- One home page per airline:
  - ten groups: the site of the airline A4E names for the group (Aegean Airlines, airBaltic, easyJet, Finnair, Icelandair,
    Jet2.com, Norwegian, Smartwings, TAP Air Portugal, Volotea);
  - IAG: the five airlines listed on https://www.iairgroup.com/ (British Airways, Iberia, Vueling, Aer Lingus, LEVEL);
  - Air France-KLM, Lufthansa Group and TUI: the airlines the group is named after (Air France, KLM, Lufthansa,
    TUI fly). The group sites of Air France-KLM and Lufthansa Group refused automated requests on 1 January 2027, so
    their full airline lists could not be read from a primary source. TUI's airline page
    (https://www.tuigroup.com/en/about-us/airline) lists five airlines; only TUI fly (tuifly.com) was taken. These
    are judgement calls.
- Each URL requested as the bare domain, redirects followed. No screening before the scan.
- The scanner checks robots.txt for `AccessibleOrNotBot` and records a site it may not fetch, or that refuses it.

## Scan

- Engine: this repository at the commit of the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with axe-core 4.14.0
  (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and IBM Equal Access
  (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run (mobile form factor, simulated throttling).
- Cookie banners: 7 of the 8 scanned pages showed a consent banner the scanner recognised; it dismissed 6 before
  testing, 1 stayed and was tested with the page.
- Limits per site as in the workflow defaults (axe/IBM budget 100 s, Lighthouse 100 s per run, hard kill at 300 s).
  No site hit a time limit. At most one request per second per site, no logins, no searches, no form submissions,
  US region IPs (GitHub-hosted runners).
- Stored: only aggregate metrics per site. No HTML, screenshots or page text are kept.

## Definitions

- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules are reported separately and never counted as WCAG failures.
- **WCAG 2.0 or 2.1 rule**: a violation of a rule tagged wcag2a, wcag2aa, wcag21a or wcag21aa. In this run the only
  WCAG 2.2 rule that failed was `target-size` (2.5.8).
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Results (aggregate, from summary.json)

- 19 sites: 8 scanned; 9 refused the bot (8 with HTTP 403, 1 with HTTP 405); 2 robots.txt files disallow the home
  page for the bot.
- 8 of 8 had at least one axe WCAG violation, all serious or critical; 5 had a critical one. 7 of 8 failed at least
  one WCAG 2.0 or 2.1 rule; 1 failed only `target-size`, and only in the desktop view. 7 of 8 had a violation in the
  mobile view.
- 39 rule violations on 265 elements; median 3 rules and 12 elements per page.
- Lighthouse accessibility (8 measured): median 93, lowest 67; 1 scored 100 (the page that failed only
  `target-size` on desktop).
- Most frequent rules (sites): label-content-name-mismatch 4, nested-interactive 4, target-size 4,
  aria-hidden-focus 3, link-name 3, meta-viewport 3; then 2 each for aria-required-attr, aria-valid-attr-value,
  button-name, color-contrast, select-name.
- IBM Equal Access confirmed at least one element on 7 of the 8. All 8 pages had needs-review results (median 34
  elements).

## Naming

Airlines are companies: posts give aggregate numbers only and do not name an airline's results. The list of
requested URLs is public; per-site results are not published.

## Caveats (must appear in the post)

- 8 pages is a very small sample: no rate from it describes airlines in general.
- Automated testing finds only part of accessibility issues (Deque: about 57% of issues by volume). A page with zero
  automated findings is not shown to conform, and a finding is not a legal finding of non-compliance.
- Home pages only, one visit, one point in time. Flight search, booking, check-in and apps are not covered.
- 11 of 19 home pages could not be scanned with this bot. Refusing automated traffic is a normal choice for airline
  sites; it says nothing about their accessibility.
- US IPs; content and consent banners may differ by location and over time.
