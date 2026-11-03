import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { clearToasts } from './components/Toast.jsx';

afterEach(() => {
  cleanup();
  clearToasts(); // the toast store is module-level; don't leak toasts between tests
});
