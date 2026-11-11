import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SensorCard, { sensorStatus } from './SensorCard.jsx';

test('an offline card says the big number is the last value before going offline', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'x', online: false, temp: 24.8, ts: Date.now() - 30 * 60000 }} />);
  expect(screen.getByText('ค่าล่าสุดก่อนออฟไลน์ (ไม่ใช่ค่าปัจจุบัน)')).toBeInTheDocument();
});

test('an online card shows no stale warning', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'x', online: true, temp: 24.8, ts: Date.now() }} />);
  expect(screen.queryByText(/ค่าล่าสุดก่อนออฟไลน์/)).not.toBeInTheDocument();
});

test('g4: a sensor that never sent data gets its own light-grey badge, not ออฟไลน์', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'ใหม่', online: false, neverReported: true, temp: null, ts: null }} />);
  const badge = screen.getByText('ยังไม่เคยส่งข้อมูล');
  expect(badge).toHaveAttribute('data-tone', 'never');
  expect(screen.queryByText('ออฟไลน์')).not.toBeInTheDocument();
  expect(screen.queryByText(/ค่าล่าสุดก่อนออฟไลน์/)).not.toBeInTheDocument();
});

test('g4: sensorStatus tells never-reported, offline, out and ok apart', () => {
  expect(sensorStatus({ online: false, neverReported: true })).toBe('never');
  expect(sensorStatus({ online: false, neverReported: false, ts: 1 })).toBe('offline');
  expect(sensorStatus({ online: true, inRange: false })).toBe('out');
  expect(sensorStatus({ online: true, inRange: true })).toBe('ok');
});

test('g4: a never-reported card is just the name, the badge and one waiting line (no empty temperature / humidity / battery)', () => {
  render(<SensorCard sensor={{ sensorId: 1, name: 'ใหม่', online: false, neverReported: true, temp: null, ts: null }} />);
  expect(screen.getByText('รอข้อมูลชุดแรกจากเซนเซอร์')).toBeInTheDocument();
  expect(screen.queryByText(/ความชื้น/)).not.toBeInTheDocument();
});
