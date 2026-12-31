# Method: "The home pages of 49 public land-grant universities" (December 2026)

List: [`research/lists/2026-12-land-grant-universities.txt`](lists/2026-12-land-grant-universities.txt) (49 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only, 20 shards.
Run: GitHub Actions run 52913054538 (31 December 2026, 06:04 to 06:09 UTC). No retry run, nothing merged.

## Question

How do the home pages of the public universities that each US state designated under the first Morrill Act (1862)
do on the WCAG checks that automated tools can decide, four months before the ADA Title II web rule's first
compliance date (26 April 2027 for public entities with a population of 50,000 or more)?

## Sample

- Source: the USDA National Institute of Food and Agriculture (NIFA) Land-grant University Website Directory,
  type "1862". One institution per state, the main university (not a college or extension office).
- 50 states, 49 universities: Cornell University (New York) is left out as a private university. Where NIFA names
  or links a university system rather than one campus (Alaska, California, Hawaii, Minnesota, Missouri, Nebraska),
  the home page of one campus is used: Fairbanks, Berkeley, Manoa, Twin Cities, Columbia and Lincoln. Every other
  URL is the one NIFA links (Oklahoma State's is `go.okstate.edu`).
- Each home page requested as listed; redirects followed and recorded (`final_url`): `uaf.edu` went to
  `uaf.edu/uaf/`, `vt.edu` to `www.vt.edu`.
- No screening before the scan. The scanner checks robots.txt for `AccessibleOrNotBot` and records a site it may
  not fetch, or that refuses it, with its status. Those sites are listed and left out of the rates.
- Whether the ADA Title II rule covers a given institution, and which compliance date applies, is a legal question
  this study does not answer for any of them.

## Scan

- Engine: this repository at the commit of the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with axe-core 4.14.0
  (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and IBM Equal Access
  (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run (mobile form factor, simulated throttling).
- Cookie banners: 16 of the 46 scanned pages showed a consent banner the scanner recognised; it dismissed 11 and
  scanned the other 5 with the banner in place.
- Limits per site as in the workflow defaults (axe/IBM budget 100 s, Lighthouse 100 s per run, hard kill at 300 s).
  No site hit a time limit. At most one request per second per site, no logins, no form submissions, US region IPs
  (GitHub-hosted runners).
- Stored: only aggregate metrics per site. No HTML, screenshots or page text are kept.

## Definitions

- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules are reported separately and never counted as WCAG failures.
- **WCAG 2.1 rule**: a violation of a rule tagged wcag2a, wcag2aa, wcag21a or wcag21aa. In this run the only
  WCAG 2.2 rule that failed was `target-size` (2.5.8 Target Size (Minimum)).
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Results (aggregate, from summary.json)

- 49 sites: 46 scanned; 1 robots.txt disallows the home page for the bot (Illinois); 2 refused the bot with
  HTTP 403 (Oklahoma State, West Virginia).
- 37 of 46 (80.4%) had at least one axe WCAG violation; all 37 serious or critical; 17 critical.
  36 of 46 (78.3%) failed at least one WCAG 2.1 rule; 1 failed only `target-size`.
- 85 rule violations on 333 elements; among the 37, a median of 2 rules and 6 elements.
- Lighthouse accessibility: median 97.5 (lowest 87); 22 scored 100, 13 of those 22 had an axe WCAG violation
  (4 only rules Lighthouse does not score, 3 only in the desktop view, 6 failures Lighthouse's own run did not report).
- Most frequent rules (sites): label-content-name-mismatch 16, aria-prohibited-attr 10, button-name 10,
  target-size 9, aria-allowed-attr 7, link-name 7, color-contrast 4.
- IBM Equal Access confirmed at least one element on 27 of the 37. 45 of 46 pages had needs-review results
  (median 41 elements).

## Caveats (must appear in the post)

- Automated testing finds only part of accessibility issues (Deque: about 57% of issues by volume). A page with zero
  automated findings is not shown to conform, and a finding is not a legal finding of non-compliance.
- Home pages only, one visit, one point in time. Courses, portals, forms and documents deeper in each site are not
  covered.
- 3 universities could not be scanned with this bot; the rates cover the 46 that could.
- US IPs; content may differ by location and over time.
