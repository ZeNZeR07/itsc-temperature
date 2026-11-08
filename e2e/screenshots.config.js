import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// Screenshot audit (t18-ui-audit): NOT part of `npx playwright test -c e2e/playwright.config.js`.
// Run: npx playwright test -c e2e/screenshots.config.js   (PNGs go to SHOTS_DIR, default G:\ITSC\_runs\shots\t18-ui-audit)
export default defineConfig({
  ...base,
  testDir: './shots',
  timeout: 300_000,
});
