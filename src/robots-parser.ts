import { createRequire } from 'node:module';

/** robots-parser CJS paketidir ve tip bildirimi NodeNext ile uyumsuzdur; burada güvenli şekilde sarılır. */
export interface RobotsRules {
  isAllowed(url: string, ua?: string): boolean | undefined;
  getCrawlDelay(ua?: string): number | undefined;
  /** robots.txt içindeki `Sitemap:` satırları (mutlak URL, dosyadaki sırayla). */
  getSitemaps(): string[];
}

const require = createRequire(import.meta.url);
const parser = require('robots-parser') as (url: string, contents: string) => RobotsRules;

export function parseRobots(robotsUrl: string, contents: string): RobotsRules {
  return parser(robotsUrl, contents);
}
