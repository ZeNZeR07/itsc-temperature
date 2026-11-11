// Shared by the FloorplanPage tests: the page confirms saving / cancelling / deleting with the shared ConfirmDialog
// (not window.confirm), so a test answers the dialog instead.
import { screen, within } from '@testing-library/react';

/** The open confirm dialog (throws when there is none). */
export const dialog = () => screen.getByRole('dialog');

/** Click a button of the open confirm dialog, e.g. answerDialog(user, 'บันทึก'). */
export const answerDialog = (user, name) => user.click(within(dialog()).getByRole('button', { name }));

/** Click the toolbar บันทึก, then confirm in the dialog. */
export async function saveNow(user) {
  await user.click(screen.getAllByRole('button', { name: 'บันทึก' })[0]);
  await answerDialog(user, 'บันทึก');
}
