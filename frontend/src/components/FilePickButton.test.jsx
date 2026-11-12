import { test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FilePickButton from './FilePickButton.jsx';

test('shows our Thai button and "ยังไม่ได้เลือกไฟล์", never the browser English text', () => {
  render(<FilePickButton label="อัปโหลดรูปผัง" caption="อัปโหลดรูปผัง (PNG/JPG)" accept="image/png" onChange={() => {}} />);
  expect(screen.getByRole('button', { name: 'เลือกไฟล์…' })).toBeInTheDocument();
  expect(screen.getByText('ยังไม่ได้เลือกไฟล์')).toBeInTheDocument();
  expect(screen.getByLabelText('อัปโหลดรูปผัง')).toHaveAttribute('accept', 'image/png');
});

test('the button opens the hidden file input; choosing a file shows its name and calls onChange', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<FilePickButton label="เลือกโมเดล" caption="โมเดล" onChange={onChange} />);
  const input = screen.getByLabelText('เลือกโมเดล');
  const click = vi.spyOn(input, 'click');
  await user.click(screen.getByRole('button', { name: 'เลือกไฟล์…' }));
  expect(click).toHaveBeenCalled();
  fireEvent.change(input, { target: { files: [new File(['x'], 'room.glb')] } });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.getByText('room.glb')).toBeInTheDocument();
});

test('a controlled fileName wins (null = nothing chosen) and disabled disables the button', () => {
  const { rerender } = render(<FilePickButton label="x" caption="c" fileName="draft.glb" onChange={() => {}} />);
  expect(screen.getByText('draft.glb')).toBeInTheDocument();
  rerender(<FilePickButton label="x" caption="c" fileName={null} disabled onChange={() => {}} />);
  expect(screen.getByText('ยังไม่ได้เลือกไฟล์')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'เลือกไฟล์…' })).toBeDisabled();
});
