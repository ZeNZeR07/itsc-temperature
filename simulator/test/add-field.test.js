import { describe, test, expect } from 'vitest';
import { syncAddField } from '../src/control/addField.js';

function field(value = '', invalid = false) {
  const attrs = new Map(invalid ? [['aria-invalid', 'true']] : []);
  return {
    value, placeholder: '',
    getAttribute: (k) => attrs.get(k) ?? null,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };
}

describe('add-sensor MAC field pre-fill', () => {
  test('fills the next free MAC when empty and not focused', () => {
    const f = field();
    expect(syncAddField(f, '02:51:4d:00:00:04', '', false)).toBe('02:51:4d:00:00:04');
    expect(f.value).toBe('02:51:4d:00:00:04');
  });

  test('placeholder always follows the next free MAC (no hard-coded :04)', () => {
    const f = field('02:51:4d:00:00:09');
    syncAddField(f, '02:51:4d:00:00:05', '', true);
    expect(f.placeholder).toBe('02:51:4d:00:00:05');
    expect(f.value).toBe('02:51:4d:00:00:09'); // user's own text untouched
  });

  test('keeps what the user is typing (focused) and what the user typed (differs from the suggestion)', () => {
    const typing = field('');
    syncAddField(typing, '02:51:4d:00:00:04', '', true);
    expect(typing.value).toBe('');
    const typed = field('02:51:4d:aa:bb:cc');
    syncAddField(typed, '02:51:4d:00:00:04', '02:51:4d:00:00:04', false);
    expect(typed.value).toBe('02:51:4d:aa:bb:cc');
  });

  test('an untouched suggestion moves on to the new next MAC', () => {
    const f = field('02:51:4d:00:00:04');
    expect(syncAddField(f, '02:51:4d:00:00:05', '02:51:4d:00:00:04', false)).toBe('02:51:4d:00:00:05');
    expect(f.value).toBe('02:51:4d:00:00:05');
  });

  test('after a failed add (aria-invalid) the user clears the box: it is refilled and the error mark goes away', () => {
    const f = field('a4:c1:38:00:00:01', true);
    // still showing the rejected text: left alone
    syncAddField(f, '02:51:4d:00:00:04', '', false);
    expect(f.value).toBe('a4:c1:38:00:00:01');
    expect(f.getAttribute('aria-invalid')).toBe('true');
    // user deletes it and clicks away
    f.value = '';
    syncAddField(f, '02:51:4d:00:00:04', '', false);
    expect(f.value).toBe('02:51:4d:00:00:04');
    expect(f.getAttribute('aria-invalid')).toBeNull();
  });
});
