import { ApiError } from '../api.js';

// Name the server gave the file: filename*=UTF-8''… or filename="…".
export function filenameFrom(contentDisposition, fallback) {
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition ?? '');
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition ?? '');
  return plain ? plain[1].trim() : fallback;
}

// Downloads a file from an authenticated API URL by fetching it (so the page knows when it is ready and can show an error
// in Thai instead of the browser showing a raw JSON page) and then saving the blob.
export async function downloadFile(url, fallbackName) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    throw new ApiError(res.status, body);
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filenameFrom(res.headers.get('Content-Disposition'), fallbackName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}
