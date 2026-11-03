import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SensorCard from './SensorCard.jsx';

test('an offline card says the big number is the last value before going offline', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'x', online: false, temp: 24.8, ts: Date.now() - 30 * 60000 }} />);
  expect(screen.getByText('ค่าล่าสุดก่อนออฟไลน์ (ไม่ใช่ค่าปัจจุบัน)')).toBeInTheDocument();
});

test('an online card shows no stale warning', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'x', online: true, temp: 24.8, ts: Date.now() }} />);
  expect(screen.queryByText(/ค่าล่าสุดก่อนออฟไลน์/)).not.toBeInTheDocument();
});
