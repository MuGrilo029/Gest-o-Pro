import { defineConfig, devices } from '@playwright/test';

/** Medição de performance. Fora da suíte normal: ver perf/README.md. */
export default defineConfig({
  testDir: '.',
  testMatch: '*.perf.ts',
  timeout: 600_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../test-results/perf',
  use: { ...devices['Desktop Chrome'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' },
});
