import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PageHeader from './PageHeader.jsx';
import StatusBadge from './StatusBadge.jsx';
import EmptyState from './EmptyState.jsx';
import LoadingState from './LoadingState.jsx';
import Notice from './Notice.jsx';
import Field from './Field.jsx';
import { Toaster, toast, clearToasts } from './Toast.jsx';
import { useConfirm } from './ConfirmDialog.jsx';

afterEach(() => {
  act(() => clearToasts());
  vi.useRealTimers();
});

test('PageHeader renders an h1, description and actions', () => {
  render(<PageHeader title="เหตุการณ์" description="รายการแจ้งเตือน" actions={<button type="button">เพิ่ม</button>} />);
  expect(screen.getByRole('heading', { level: 1, name: 'เหตุการณ์' })).toBeInTheDocument();
  expect(screen.getByText('รายการแจ้งเตือน')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'เพิ่ม' })).toBeInTheDocument();
});

test('StatusBadge exposes its tone and passes extra props through', () => {
  render(<StatusBadge tone="danger" data-testid="state">เปิดอยู่</StatusBadge>);
  const b = screen.getByTestId('state');
  expect(b).toHaveTextContent(/^เปิดอยู่$/);
  expect(b).toHaveAttribute('data-tone', 'danger');
  expect(b.className).toContain('bg-red-100');
});

test('EmptyState and LoadingState render Thai text', () => {
  render(
    <>
      <EmptyState title="ยังไม่มีเหตุการณ์">ระบบจะแสดงที่นี่</EmptyState>
      <LoadingState />
    </>,
  );
  expect(screen.getByText('ยังไม่มีเหตุการณ์')).toBeInTheDocument();
  expect(screen.getByText('ระบบจะแสดงที่นี่')).toBeInTheDocument();
  expect(screen.getByText('กำลังโหลด...')).toBeInTheDocument();
});

test('Notice error is an alert with a retry button', async () => {
  const onRetry = vi.fn();
  render(<Notice tone="error" onRetry={onRetry}>โหลดไม่สำเร็จ</Notice>);
  expect(screen.getByRole('alert')).toHaveTextContent('โหลดไม่สำเร็จ');
  await userEvent.setup().click(screen.getByRole('button', { name: 'ลองใหม่' }));
  expect(onRetry).toHaveBeenCalled();
});

test('Field links label, hint and error to the input', () => {
  render(
    <Field label="ชื่อผู้ใช้" hint="a-z, 0-9" error="ต้องมีอย่างน้อย 3 ตัวอักษร">
      <input />
    </Field>,
  );
  const input = screen.getByLabelText('ชื่อผู้ใช้');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAccessibleDescription(/a-z, 0-9/);
  expect(input).toHaveAccessibleDescription(/ต้องมีอย่างน้อย 3 ตัวอักษร/);
});

test('Field without error is not marked invalid', () => {
  render(<Field label="ชื่อ"><input /></Field>);
  expect(screen.getByLabelText('ชื่อ')).not.toHaveAttribute('aria-invalid', 'true');
});

test('toast shows a status message that disappears by itself', () => {
  vi.useFakeTimers();
  render(<Toaster />);
  act(() => toast('บันทึกแล้ว'));
  expect(screen.getByRole('status')).toHaveTextContent('บันทึกแล้ว');
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.queryByText('บันทึกแล้ว')).not.toBeInTheDocument();
});

test('error toast can be closed by hand', async () => {
  render(<Toaster />);
  act(() => toast('ไม่สำเร็จ', 'error'));
  await userEvent.setup().click(screen.getByRole('button', { name: 'ปิดข้อความ' }));
  expect(screen.queryByText('ไม่สำเร็จ')).not.toBeInTheDocument();
});

function ConfirmHarness({ onResult }) {
  const [confirm, dialog] = useConfirm();
  return (
    <>
      <button type="button" onClick={async () => onResult(await confirm({ title: 'ปิดบัญชี?', message: 'ผู้ใช้จะเข้าระบบไม่ได้', confirmLabel: 'ปิดบัญชี' }))}>
        เริ่ม
      </button>
      {dialog}
    </>
  );
}

test('useConfirm resolves true on confirm and false on cancel / Escape', async () => {
  const user = userEvent.setup();
  const onResult = vi.fn();
  render(<ConfirmHarness onResult={onResult} />);

  await user.click(screen.getByRole('button', { name: 'เริ่ม' }));
  const dialog = screen.getByRole('dialog', { name: 'ปิดบัญชี?' });
  expect(dialog).toHaveTextContent('ผู้ใช้จะเข้าระบบไม่ได้');
  await user.click(screen.getByRole('button', { name: 'ปิดบัญชี' }));
  expect(onResult).toHaveBeenLastCalledWith(true);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'เริ่ม' }));
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(onResult).toHaveBeenLastCalledWith(false);

  await user.click(screen.getByRole('button', { name: 'เริ่ม' }));
  await user.keyboard('{Escape}');
  expect(onResult).toHaveBeenLastCalledWith(false);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('useConfirm can list the things about to change (items) inside the dialog', async () => {
  const user = userEvent.setup();
  const onResult = vi.fn();
  function Harness() {
    const [confirm, dialog] = useConfirm();
    return (
      <>
        <button type="button" onClick={async () => onResult(await confirm({ title: 'บันทึก?', items: ['เพิ่มแอร์ AC-5', 'ย้ายเซนเซอร์ โต๊ะกลาง'], confirmLabel: 'บันทึก', tone: 'primary' }))}>เริ่ม</button>
        {dialog}
      </>
    );
  }
  render(<Harness />);
  await user.click(screen.getByRole('button', { name: 'เริ่ม' }));
  const list = within(screen.getByRole('dialog', { name: 'บันทึก?' })).getAllByRole('listitem');
  expect(list.map((li) => li.textContent)).toEqual(['เพิ่มแอร์ AC-5', 'ย้ายเซนเซอร์ โต๊ะกลาง']);
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  expect(onResult).toHaveBeenLastCalledWith(true);
});
