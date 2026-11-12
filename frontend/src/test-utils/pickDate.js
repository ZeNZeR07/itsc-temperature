import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { THAI_MONTHS, toBuddhistYear } from '../lib/thaiDate.js';

// Drives the ThaiDatePicker like a user: open the field, choose month + B.E. year, click the day.
export async function pickDate(label, ymd, user = userEvent.setup()) {
  const [y, m, d] = ymd.split('-').map(Number);
  await user.click(screen.getByLabelText(label));
  const dlg = screen.getByRole('dialog', { name: 'เลือกวันที่' });
  await user.selectOptions(within(dlg).getByLabelText('ปี พ.ศ.'), String(toBuddhistYear(y)));
  await user.selectOptions(within(dlg).getByLabelText('เดือน'), String(m));
  await user.click(within(dlg).getByRole('button', { name: `${d} ${THAI_MONTHS[m - 1]} ${toBuddhistYear(y)}` }));
}

export const dateValue = (label) => screen.getByLabelText(label).getAttribute('data-value');
