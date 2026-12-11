import { defineConfig } from 'vitest/config';

// node:test tabanlı mevcut birim testleri (src/*.test.ts) `pnpm test:unit` ile koşar; vitest yalnız test/ dizinini alır.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
