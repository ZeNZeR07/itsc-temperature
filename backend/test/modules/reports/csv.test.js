import { test, expect } from 'vitest';
import { toCsv } from '../../../src/modules/reports/csv.js';

const cols = [{ key: 'a', header: 'A' }, { key: 'b', header: 'B' }];

test('BOM, CRLF and header row', () => {
  const out = toCsv([{ a: 1, b: 'x' }], cols);
  expect(out).toBe('﻿A,B\r\n1,x\r\n');
});

test('quotes cells with comma, quote or newline per RFC 4180', () => {
  const out = toCsv([{ a: 'a,b', b: 'say "hi"\nnow' }], cols);
  expect(out).toBe('﻿A,B\r\n"a,b","say ""hi""\nnow"\r\n');
});

test('formula-looking strings get a leading apostrophe', () => {
  const out = toCsv([{ a: '=SUM(A1)', b: '+1' }, { a: '-x', b: '@y' }, { a: '\tz', b: 'ok' }], cols);
  const lines = out.split('\r\n');
  expect(lines[1]).toBe("'=SUM(A1),'+1");
  expect(lines[2]).toBe("'-x,'@y");
  expect(lines[3]).toBe("'\tz,ok");
});

test('negative numbers stay numeric; null/undefined become empty; Thai text is kept', () => {
  const out = toCsv([{ a: -3.5, b: null }, { a: undefined, b: 'โต๊ะกลาง' }], cols);
  expect(out.split('\r\n').slice(1, 3)).toEqual(['-3.5,', ',โต๊ะกลาง']);
});
