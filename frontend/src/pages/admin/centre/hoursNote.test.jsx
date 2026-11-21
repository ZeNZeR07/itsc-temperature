import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HoursTable } from './HoursEditor.jsx';

// g3-data: the opening hours also decide what the data coverage / % in range count — the note says so where the hours are set
test('the opening-hours note says coverage and % in range count only the open hours', () => {
  render(<HoursTable rows={[]} onChange={() => {}} readOnly />);
  expect(screen.getByText(/ความครบถ้วนของข้อมูลและ % ในเกณฑ์นับเฉพาะเวลาเปิด/)).toBeInTheDocument();
});
