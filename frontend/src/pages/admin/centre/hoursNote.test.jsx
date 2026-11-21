import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HoursTable } from './HoursEditor.jsx';

// g3-data: the opening hours also decide what the data coverage / % in range count — the note says so where the hours are set
test('the opening-hours note says coverage and % in range count only the open hours', () => {
  render(<HoursTable rows={[]} onChange={() => {}} readOnly />);
  expect(screen.getByText(/ความครบถ้วนของข้อมูลและ % ในเกณฑ์ นับเฉพาะเวลาเปิด/)).toBeInTheDocument();
});

// b8-temp-hours: the temperature rule now follows the opening hours too — the centre page says so
test('the opening-hours note lists the temperature rule', () => {
  render(<HoursTable rows={[]} onChange={() => {}} readOnly />);
  expect(screen.getByText(/อุณหภูมินอกเกณฑ์/)).toHaveTextContent('ตรวจเฉพาะช่วงเปิดทำการ');
});
