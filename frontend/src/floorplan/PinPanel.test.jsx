import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PinPanel from './PinPanel.jsx';

const room = { id: 1, width_m: 23.88, depth_m: 6.31 };
const noop = vi.fn();
const panel = (kind, item) => render(
  <MemoryRouter>
    <PinPanel kind={kind} item={item} room={room} onUpdate={noop} onDisable={noop} onRemove={noop} onClose={noop} />
  </MemoryRouter>,
);

test('AC panel shows the estimated temperature with ~ and explains it, no percentage', () => {
  panel('ac', { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 3, y_m: 3, est_temp: 24.24, confidence: 0.5 });
  const est = screen.getByTestId('ac-estimate');
  expect(est).toHaveTextContent('~24.2 °C');
  expect(est.textContent).not.toMatch(/%/);
  expect(screen.getByText('~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง)')).toBeInTheDocument();
});

test('AC panel: too far from sensors shows ~ ข้อมูลไม่พอ', () => {
  panel('ac', { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 3, y_m: 3, est_temp: 24.24, confidence: 0.1, enough: false });
  expect(screen.getByTestId('ac-estimate')).toHaveTextContent('~ ข้อมูลไม่พอ');
});

test('AC panel: no estimate at all shows the same short ~ ข้อมูลไม่พอ as the plan (never ไม่มีข้อมูล)', () => {
  panel('ac', { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 3, y_m: 3, est_temp: null });
  expect(screen.getByTestId('ac-estimate')).toHaveTextContent('~ ข้อมูลไม่พอ');
  expect(screen.getByTestId('ac-estimate')).not.toHaveTextContent('ไม่มีข้อมูล');
});

test('sensor panel shows the measured value without ~ and points to จัดการ > เซนเซอร์ for renaming', () => {
  panel('sensor', { sensorId: 7, name: 'โต๊ะกลาง', x_m: 3, y_m: 3, temp: 24.24 });
  expect(screen.queryByTestId('ac-estimate')).not.toBeInTheDocument();
  expect(screen.getByText('24.2 °C')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'จัดการ > เซนเซอร์' })).toHaveAttribute('href', '/admin/sensors/7');
});

test('g4 P22: the sensor panel title is just the name (no doubled "เซนเซอร์ เซนเซอร์ ...")', () => {
  panel('sensor', { sensorId: 7, name: 'เซนเซอร์ HQ2 B', x_m: 3, y_m: 3, temp: 24.24 });
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^เซนเซอร์ HQ2 B$/);
});
