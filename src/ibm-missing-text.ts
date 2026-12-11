import { pathToFileURL } from 'node:url';
import { ibmGroupMessage, ibmMetadata, ibmWcagRuleIds } from './ibm-rules.js';
import { RULE_TEXT_TR_IBM } from './rule-text-tr.js';

/**
 * WCAG ihlali üretebilen ama Türkçe metni olmayan IBM kuralları (Arda'nın doldurma listesi).
 * `pnpm ibm:missing-text`: kural kimliği + IBM İngilizce mesajı, sekmeyle ayrılmış.
 */
export const MISSING_TEXT_IBM: readonly string[] = ibmWcagRuleIds(ibmMetadata()).filter((id) => !(id in RULE_TEXT_TR_IBM));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const meta = ibmMetadata();
  process.stdout.write(`${MISSING_TEXT_IBM.map((id) => `${id}\t${ibmGroupMessage(meta, id)}`).join('\n')}\n`);
  process.stderr.write(`${MISSING_TEXT_IBM.length} IBM kuralında Türkçe metin yok.\n`);
}
