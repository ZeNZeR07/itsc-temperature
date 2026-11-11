import { errorMessage } from '../lib/errors.js';

/**
 * Sends the draft's changes one after another with `request(url, {method, body})` (apiFetch).
 * Stops at the first failure: the failed item and everything after it stay unsaved.
 */
export async function saveChanges(changes, request) {
  const saved = [];
  for (const c of changes) {
    try {
      // a model upload also names its file (the page keeps the bytes); everything else is a plain JSON request
      await request(c.url, { method: c.method, body: c.body, ...(c.fileId !== undefined && { fileId: c.fileId, fileName: c.fileName }) });
      saved.push(c);
    } catch (error) {
      return { ok: false, saved, failed: c, error, remaining: changes.slice(saved.length) };
    }
  }
  return { ok: true, saved, failed: null, error: null, remaining: [] };
}

export function failureMessage({ saved, failed, error, remaining }) {
  return `บันทึกไม่สำเร็จที่รายการ “${failed.label}”: ${errorMessage(error)} · บันทึกแล้ว ${saved.length} รายการ, ยังไม่บันทึก ${remaining.length} รายการ (ยังอยู่ในฉบับร่าง)`;
}
