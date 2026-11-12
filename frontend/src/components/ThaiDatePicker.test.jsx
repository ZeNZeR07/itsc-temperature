import { useState } from 'react';
import { test, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ThaiDatePicker from './ThaiDatePicker.jsx';
import Field from './Field.jsx';

function Harness({ initial = '2026-11-09', clearable = false, onValue }) {
  const [v, setV] = useState(initial);
  return (
    <Field label="วันที่เริ่ม">
      <ThaiDatePicker value={v} clearable={clearable} onChange={(x) => { setV(x); onValue?.(x); }} />
    </Field>
  );
}

test('shows the date as day + Thai month + B.E. year, never mm/dd/yyyy', () => {
  render(<Harness />);
  const btn = screen.getByLabelText('วันที่เริ่ม');
  expect(btn).toHaveTextContent('9 พ.ย. 2569');
  expect(btn).toHaveAttribute('data-value', '2026-11-09');
  expect(btn.textContent).not.toMatch(/\d+\/\d+\/\d+/);
});

test('empty value shows a Thai placeholder', () => {
  render(<Harness initial="" />);
  expect(screen.getByLabelText('วันที่เริ่ม')).toHaveTextContent('เลือกวันที่');
});

test('opens a calendar with the Thai month name and B.E. year; picking a day sets the Gregorian YYYY-MM-DD and closes', async () => {
  const user = userEvent.setup();
  const onValue = vi.fn();
  render(<Harness onValue={onValue} />);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  const dlg = screen.getByRole('dialog', { name: 'เลือกวันที่' });
  expect(within(dlg).getByLabelText('เดือน')).toHaveValue('11');
  expect(within(dlg).getByLabelText('ปี พ.ศ.')).toHaveValue('2569');
  expect(within(dlg).getByRole('button', { name: '9 พฤศจิกายน 2569' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(within(dlg).getByRole('button', { name: '12 พฤศจิกายน 2569' }));
  expect(onValue).toHaveBeenCalledWith('2026-11-12');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByLabelText('วันที่เริ่ม')).toHaveTextContent('12 พ.ย. 2569');
});

test('month and year selectors and the arrows move the calendar (B.E. year in the list)', async () => {
  const user = userEvent.setup();
  const onValue = vi.fn();
  render(<Harness onValue={onValue} />);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  const dlg = screen.getByRole('dialog');
  await user.selectOptions(within(dlg).getByLabelText('เดือน'), '9');
  await user.click(within(dlg).getByRole('button', { name: '11 กันยายน 2569' }));
  expect(onValue).toHaveBeenLastCalledWith('2026-09-11');

  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  const dlg2 = screen.getByRole('dialog');
  await user.click(within(dlg2).getByRole('button', { name: 'เดือนก่อนหน้า' }));
  expect(within(dlg2).getByLabelText('เดือน')).toHaveValue('8');
  await user.click(within(dlg2).getByRole('button', { name: 'เดือนถัดไป' }));
  await user.click(within(dlg2).getByRole('button', { name: 'เดือนถัดไป' }));
  expect(within(dlg2).getByLabelText('เดือน')).toHaveValue('10');
  await user.selectOptions(within(dlg2).getByLabelText('ปี พ.ศ.'), '2568');
  await user.click(within(dlg2).getByRole('button', { name: '1 ตุลาคม 2568' }));
  expect(onValue).toHaveBeenLastCalledWith('2025-10-01');
});

test('December -> next month rolls the Buddhist year', async () => {
  const user = userEvent.setup();
  render(<Harness initial="2026-12-15" />);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  const dlg = screen.getByRole('dialog');
  await user.click(within(dlg).getByRole('button', { name: 'เดือนถัดไป' }));
  expect(within(dlg).getByLabelText('เดือน')).toHaveValue('1');
  expect(within(dlg).getByLabelText('ปี พ.ศ.')).toHaveValue('2570');
});

test('Escape closes without changing the value and returns focus to the field', async () => {
  const user = userEvent.setup();
  const onValue = vi.fn();
  render(<Harness onValue={onValue} />);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(onValue).not.toHaveBeenCalled();
  expect(screen.getByLabelText('วันที่เริ่ม')).toHaveFocus();
});

test('clicking outside closes it', async () => {
  const user = userEvent.setup();
  render(<div><p>นอกกรอบ</p><Harness /></div>);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  await user.click(screen.getByText('นอกกรอบ'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('"วันนี้" picks today in Asia/Bangkok; "ล้าง" only when clearable', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-08T17:30:00Z')); // already 9 Nov in Bangkok
  try {
    const user = userEvent.setup();
    const onValue = vi.fn();
    const { unmount } = render(<Harness initial="2026-01-01" onValue={onValue} />);
    await user.click(screen.getByLabelText('วันที่เริ่ม'));
    expect(screen.queryByRole('button', { name: 'ล้าง' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'วันนี้' }));
    expect(onValue).toHaveBeenLastCalledWith('2026-11-09');
    unmount();

    render(<Harness clearable onValue={onValue} />);
    await user.click(screen.getByLabelText('วันที่เริ่ม'));
    await user.click(screen.getByRole('button', { name: 'ล้าง' }));
    expect(onValue).toHaveBeenLastCalledWith('');
    expect(screen.getByLabelText('วันที่เริ่ม')).toHaveTextContent('เลือกวันที่');
  } finally {
    vi.useRealTimers();
  }
});

test('arrow keys move between days', async () => {
  const user = userEvent.setup();
  const onValue = vi.fn();
  render(<Harness onValue={onValue} />);
  await user.click(screen.getByLabelText('วันที่เริ่ม'));
  const dlg = screen.getByRole('dialog');
  expect(within(dlg).getByRole('button', { name: '9 พฤศจิกายน 2569' })).toHaveFocus();
  await user.keyboard('{ArrowRight}{ArrowDown}');
  expect(within(dlg).getByRole('button', { name: '17 พฤศจิกายน 2569' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onValue).toHaveBeenLastCalledWith('2026-11-17');
});

test('invalid state is passed through (aria-invalid on the trigger)', () => {
  render(<Field label="ถึงวันที่" error="ผิด"><ThaiDatePicker value="2026-11-01" onChange={() => {}} /></Field>);
  expect(screen.getByLabelText('ถึงวันที่')).toHaveAttribute('aria-invalid', 'true');
});
