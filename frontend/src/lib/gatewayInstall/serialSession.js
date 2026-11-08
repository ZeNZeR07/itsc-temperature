// Thin wrapper around a Web Serial port that talks to the Tasmota console: 115200 baud, lines in, lines out.
// Keeps the whole log of the session so the install steps can look back at what Tasmota printed.
export class InstallError extends Error {
  constructor(code, detail = null) {
    super(code);
    this.name = 'InstallError';
    this.code = code;
    this.detail = detail;
  }
}

export async function openSession(port, { baudRate = 115200 } = {}) {
  try {
    await port.open({ baudRate });
  } catch (err) {
    // Chrome: "Failed to open serial port." (NetworkError) when another program or tab holds the port; InvalidStateError if already open
    throw new InstallError('port_busy', err?.message ?? null);
  }
  const lines = [];
  const waiters = new Set();
  const reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let buf = '';
  let closed = false;

  function push(line) {
    lines.push(line);
    for (const w of [...waiters]) w(line);
  }

  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split(/\r\n|\n|\r/);
        buf = parts.pop();
        for (const p of parts) if (p.trim()) push(p.trim());
      }
    } catch { /* port unplugged or closed */ }
  })();

  return {
    lines,
    mark: () => lines.length,
    since: (mark) => lines.slice(Math.min(mark, lines.length)),
    async writeLine(text) {
      await writer.write(enc.encode(`${text}\r\n`)); // Tasmota wants NL + CR
    },
    // Resolves with the first line (at or after `mark`) for which test(line) is truthy, else rejects with timeout.
    waitFor(test, { mark = lines.length, timeoutMs = 5000 } = {}) {
      return new Promise((resolve, reject) => {
        for (const l of lines.slice(Math.min(mark, lines.length))) if (test(l)) return resolve(l);
        const w = (l) => { if (test(l)) { cleanup(); resolve(l); } };
        const timer = setTimeout(() => { cleanup(); reject(new InstallError('timeout')); }, timeoutMs);
        const cleanup = () => { clearTimeout(timer); waiters.delete(w); };
        waiters.add(w);
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      try { await reader.cancel(); } catch { /* ignore */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
      try { writer.releaseLock(); } catch { /* ignore */ }
      await pump.catch(() => {});
      try { await port.close(); } catch { /* ignore */ }
    },
  };
}
