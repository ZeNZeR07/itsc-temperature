import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import Legend from './Legend.jsx';

test('legend explains that AC values are estimates (~) and never mentions confidence', () => {
  render(<Legend tMin={18} tMax={26} />);
  const legend = screen.getByRole('list', { name: 'คำอธิบายสี' });
  expect(legend.textContent).toContain('~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง เพราะแอร์ไม่มีเซนเซอร์ของตัวเอง');
  expect(legend.textContent).not.toMatch(/ความมั่นใจ/);
});

test('g4 legend never nests parentheses', () => {
  render(<Legend tMin={18} tMax={26} />);
  const text = screen.getByRole('list', { name: 'คำอธิบายสี' }).textContent;
  expect(text).not.toMatch(/\([^)]*\(/);
});
