import { defineConfig } from '@playwright/test';

export const BASE_URL = 'http://localhost:3999';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.js',
  // One shared backend + database, so run serially.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    locale: 'th-TH',
    trace: 'retain-on-failure',
    acceptDownloads: true,
  },
  // SwiftShader gives headless Chromium a software WebGL so the 3D view really renders.
  projects: [{ name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } } }],
});
