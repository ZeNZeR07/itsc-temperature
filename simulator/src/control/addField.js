// Pre-fill logic of the "เพิ่มเซนเซอร์จำลอง" MAC field, kept apart from app.js so it can be unit-tested without a browser.
// `input` is the text field (value / placeholder / attributes), `focused` says whether the user is typing in it,
// `suggested` is the value we filled in last time. Returns the new `suggested`.
export function syncAddField(input, nextMac, suggested, focused) {
  const next = nextMac ?? '';
  // the placeholder always shows the next free MAC, so it is right even when the field was cleared
  input.placeholder = next;
  if (!focused && (input.value === '' || input.value === suggested)) {
    input.value = next;
    // an old error ("must start with 02:51:4D") no longer describes what is in the box
    input.removeAttribute('aria-invalid');
  }
  return next;
}
