# Method: "The home pages of all 50 US state governments" (December 2026)

List: [`research/lists/2026-12-us-state-portals.txt`](lists/2026-12-us-state-portals.txt) (50 home pages).
Workflow: [`.github/workflows/research-scan.yml`](../.github/workflows/research-scan.yml), mode `full`, home page only, 20 shards.
Run: GitHub Actions run 52254995363 (28 December 2026, 08:16 to 08:19 UTC). No retry run, nothing merged.

## Question

How do the home pages of the 50 US state governments do on the WCAG checks that automated tools can decide,
four months before the ADA Title II web rule's first compliance date (26 April 2027 for public entities with a
population of 50,000 or more)?

## Sample

- One URL per state: the main domain of the state government (for example `ca.gov`, `texas.gov`, `mass.gov`,
  `portal.ct.gov`, `myflorida.com`), requested as `https://<domain>/`. This is a census of 50 states, not a sample.
- No screening before the scan. The scanner itself checks robots.txt for `AccessibleOrNotBot` before the home page
  and records a site it may not fetch, or that refuses it, with its status. Those sites are listed with that status
  and left out of the rates.
- Redirects are followed and recorded (`final_url`). Notable: `illinois.gov` sent the bot to `dceo.illinois.gov`
  (the Department of Commerce and Economic Opportunity site), and `hawaii.gov` to `portal.ehawaii.gov`. Results are
  for the page the bot was served.

## Scan

- Engine: this repository at the commit of the run, `pnpm scan <url> --mode full --home-only`.
- Per site: the home page in desktop (1280x800) and mobile (390x844) viewports, each checked with axe-core 4.14.0
  (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice) and IBM Equal Access
  (accessibility-checker-engine 4.0.34); then one Lighthouse 13.5.0 run (mobile form factor, simulated throttling).
- Cookie banners: none of the 37 scanned pages showed a consent banner the scanner recognised.
- Limits per site as in the workflow defaults (axe/IBM budget 100 s, Lighthouse 100 s per run, hard kill at 300 s).
  No site hit a time limit. At most one request per second per site, no logins, no form submissions, US region IPs
  (GitHub-hosted runners).
- Stored: only aggregate metrics per site (violation counts by impact, rule ids with element counts and viewports,
  needs-review counts, IBM confirmation counts, Lighthouse scores). No HTML, screenshots or page text are kept.

## Definitions

- **axe WCAG violation**: an axe-core rule with a WCAG 2.x A/AA tag that failed on the desktop or mobile view.
  `best-practice` rules are reported separately and never counted as WCAG failures.
- **WCAG 2.1 rule**: a violation of a rule tagged wcag2a, wcag2aa, wcag21a or wcag21aa. In this run the only
  WCAG 2.2 rule that failed was `target-size` (2.5.8 Target Size (Minimum)), which is not part of WCAG 2.1, the
  standard the ADA Title II rule adopts.
- **IBM confirmed**: an IBM Equal Access result on the same element and WCAG criterion as an axe finding.
- **Needs review**: axe "incomplete" results that automation cannot decide (not counted as failures).

## Results (aggregate, from summary.json)

- 50 sites: 37 scanned; 5 robots.txt disallows the home page for the bot (NV, NM, VA, WA, WY); 7 refused the bot
  (HTTP 403 or a bot challenge: AZ, CO, ME, MA, MI, MN, TN); 1 home page answered HTTP 404 to the bot (OH).
- 30 of 37 (81.1%) had at least one axe WCAG violation; all 30 serious or critical; 7 critical.
  24 of 37 (64.9%) failed at least one WCAG 2.1 rule; 6 failed only `target-size`.
- 56 rule violations on 505 elements; among the 30, a median of 1 rule and 3.5 elements.
- Lighthouse accessibility: median 97 (lowest 80); 12 scored 100, 6 of those 12 had an axe WCAG violation.
- Most frequent rules (sites): target-size 11, link-name 8, frame-title 7, color-contrast 5,
  label-content-name-mismatch 5, list 4, button-name 3.
- IBM Equal Access confirmed at least one element on 20 of the 30. 36 of 37 pages had needs-review results
  (median 29 elements).

## Caveats (must appear in the post)

- Automated testing finds only part of accessibility issues (Deque: about 57% of issues by volume). A page with zero
  automated findings is not shown to conform, and a finding is not a legal finding of non-compliance.
- Home pages only, one visit, one point in time. Services, forms and documents deeper in each site are not covered,
  and the ADA Title II rule covers all of them.
- 13 states could not be scanned with this bot; the rates cover the 37 that could.
- US IPs; content may differ by location and over time.
