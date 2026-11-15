// Minimal lint: catch undeclared identifiers / components (e.g. a missing import) that vitest and vite build miss.
// Only no-undef and react/jsx-no-undef are errors; the rest of the recommended rules stay off to avoid churn.
import globals from 'globals';
import react from 'eslint-plugin-react';
// registered (no rules turned on) so existing eslint-disable comments for their rules resolve
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', 'e2e/test-results/**', 'e2e/.tmp/**', 'e2e/fixtures/**', 'docs/**', '**/.pv/**'] },
  {
    files: ['**/*.{js,mjs,jsx}'],
    plugins: { react, 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node },
    },
    rules: {
      'no-undef': 'error',
      'react/jsx-no-undef': 'error',
      'react/jsx-uses-vars': 'error',
    },
  },
  // e2e: page.evaluate callbacks run in the browser
  { files: ['frontend/**/*.{js,jsx}', 'e2e/tests/**/*.js', 'simulator/src/control/app.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['**/*.test.{js,jsx}', '**/test/**/*.js', 'frontend/src/test/**'], languageOptions: { globals: { ...globals.vitest } } },
];
