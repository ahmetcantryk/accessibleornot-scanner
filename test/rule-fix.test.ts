import { describe, expect, it } from 'vitest';
import { RULE_FIX_TR } from '../src/rule-fix-tr.js';
import { RULE_TEXT_TR } from '../src/rule-text-tr.js';

describe('RULE_FIX_TR', () => {
  it('RULE_TEXT_TR ile aynı kural seti (tek kaynak: rule-text-tr)', () => {
    expect(Object.keys(RULE_FIX_TR).sort()).toEqual(Object.keys(RULE_TEXT_TR).sort());
  });

  it('her kayıtta düzeltme metni ve geçerli efor var', () => {
    for (const [id, f] of Object.entries(RULE_FIX_TR)) {
      expect(f.fix.length, id).toBeGreaterThan(20);
      expect(['dakika', 'saat', 'gün'], id).toContain(f.effort);
    }
  });
});
