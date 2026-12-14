# AccessibleOrNot scanner

The scanning engine behind [accessibleornot.com](https://accessibleornot.com). It opens a website the way a visitor would, in a real Chromium browser, and checks it with open engines:

- [axe-core](https://github.com/dequelabs/axe-core) (Deque) for WCAG 2.2 rules
- [IBM Equal Access](https://github.com/IBMa/equal-access) as a second opinion
- [Lighthouse](https://github.com/GoogleChrome/lighthouse) for performance metrics

It finds the site's page templates (home, category, product, article, form, checkout), scans a sample of each, ranks findings by how many people they stop, and lists what automation cannot decide as "needs a human check". It never injects an overlay and never claims a site is compliant.

## How it runs

The hosted service queues scan requests. This repository's GitHub Actions workflow (`.github/workflows/scan-runner.yml`) is dispatched when a request arrives: it claims jobs from the AccessibleOrNot API, scans, and posts results back. It respects `robots.txt` and scans politely.

## Run it locally

```bash
pnpm install
pnpm exec playwright install chromium
pnpm scan https://example.com          # one-off scan, writes a JSON + Markdown report
pnpm test                               # unit and runner tests
```

## Research scans

`.github/workflows/research-scan.yml` scans a committed list (`research/lists/<name>.txt`) in parallel shards for our data-driven blog posts. It never touches the API, scans one site at a time per job with a hard per-site time limit, respects `robots.txt`, and keeps only aggregate metrics (counts, rule ids, scores); raw reports with third-party page content never leave the runner. Each list has a `research/METHOD-<name>.md` with sampling, dates, engine versions and limits.

```bash
pnpm scan https://example.com --home-only   # home page only (desktop + mobile, Lighthouse on the home page)
```

Internal design notes (Turkish): [docs-README.tr.md](docs-README.tr.md). Third-party notices: [NOTICE](NOTICE).

## License

[MIT](LICENSE). The engines it uses keep their own licenses, see [NOTICE](NOTICE).
