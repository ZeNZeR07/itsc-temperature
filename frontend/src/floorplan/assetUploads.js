// Floor-plan file uploads (2D plan image, 3D model): size/type checks done before sending, Thai error text for
// the server's error codes, and the multipart POST itself.
import { errorMessage } from '../lib/errors.js';

const MB = 1024 * 1024;

export const KINDS = {
  plan2d: { maxBytes: 10 * MB },
  model3d: { maxBytes: 30 * MB },
};

const TEXT = {
  plan2d: {
    invalid_file_type: 'รองรับเฉพาะไฟล์รูป PNG หรือ JPG',
    file_too_large: 'ไฟล์ใหญ่เกิน 10 MB',
  },
  model3d: {
    invalid_file_type: 'รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb',
    file_too_large: 'โมเดลใหญ่เกิน 30 MB',
  },
};

/** Thai message for anything thrown while uploading `kind` ('plan2d' | 'model3d'). */
export function uploadErrorMessage(kind, err) {
  if (err?.thai) return err.thai;
  const code = err?.body?.error ?? (err?.status === 413 ? 'file_too_large' : null);
  return TEXT[kind][code] ?? errorMessage(err);
}

const ext = (name) => /\.([^.]+)$/.exec(name ?? '')?.[1].toLowerCase() ?? '';

/** Returns a Thai error text when the file is clearly not acceptable, else null. */
export function checkPlanFile(file) {
  const okType = ['image/png', 'image/jpeg'].includes(file.type) || ['png', 'jpg', 'jpeg'].includes(ext(file.name));
  if (!okType || (file.type && !['image/png', 'image/jpeg'].includes(file.type))) return TEXT.plan2d.invalid_file_type;
  if (file.size > KINDS.plan2d.maxBytes) return TEXT.plan2d.file_too_large;
  return null;
}

export const isHtmlModel = (file) => ['html', 'htm'].includes(ext(file.name));

export function checkModelFile(file) {
  if (!['glb', 'html', 'htm'].includes(ext(file.name))) return TEXT.model3d.invalid_file_type;
  if (file.size > KINDS.model3d.maxBytes) return TEXT.model3d.file_too_large;
  return null;
}

/**
 * POST a file to /api/rooms/:id/<kind>. Throws { status, body } on a non-2xx answer.
 * `fields` (model3d only): the alignment, sent as text fields in the same request as the file.
 */
export async function postRoomFile(roomId, kind, blob, filename, fields = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append('file', blob, filename);
  const res = await fetch(`/api/rooms/${roomId}/${kind}`, { method: 'POST', body: fd, credentials: 'include' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw Object.assign(new Error('upload'), { status: res.status, body });
  }
  return res.json().catch(() => null);
}
