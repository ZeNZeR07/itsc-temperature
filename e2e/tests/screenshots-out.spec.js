import path from 'node:path';
import { test, expect } from '@playwright/test';
import { DEFAULT_OUT, shotsDir } from '../shots/out.js';

// t18-ui-audit: the screenshot audit's default folder must be the real Windows path (no TAB, backslashes kept).
test('screenshot audit writes to G:\\ITSC\\_runs\\shots\\t18-ui-audit unless SHOTS_DIR is set', () => {
  expect(DEFAULT_OUT).toBe('G:\\ITSC\\_runs\\shots\\t18-ui-audit');
  expect(DEFAULT_OUT).not.toMatch(/\t/);
  expect(path.win32.isAbsolute(DEFAULT_OUT)).toBe(true);
  expect(shotsDir({})).toBe(DEFAULT_OUT);
  expect(shotsDir({ SHOTS_DIR: 'X:\\elsewhere' })).toBe('X:\\elsewhere');
});
