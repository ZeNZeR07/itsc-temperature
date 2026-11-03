const UTF8_BOM = '﻿';
const DANGEROUS = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return '';
  let s;
  if (typeof value === 'number') s = String(value); // numbers (incl. negative) are never formula-prefixed
  else {
    s = String(value);
    if (DANGEROUS.test(s)) s = `'${s}`;
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// RFC 4180 with CRLF, UTF-8 BOM and spreadsheet-formula neutralisation.
export function toCsv(rows, columns) {
  const lines = [columns.map((c) => cell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => cell(row[c.key])).join(','));
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}
