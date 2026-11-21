import { test, expect } from 'vitest';
import {
  formatTemp, formatDateTime, roleLabel, formatTime, formatDayTime, formatDate, formatPercent, formatAgo, formatRange,
  formatDuration, formatDurationExact, formatEstimate, ESTIMATE_NOTE, plainName,
} from './format.js';

const T = Date.UTC(2026, 10, 3, 7, 5); // 14:05 Bangkok

test('formatTime is HH:mm in Asia/Bangkok', () => {
  expect(formatTime(T)).toBe('14:05');
  expect(formatTime(Date.UTC(2026, 10, 3, 17, 0))).toBe('00:00');
  expect(formatTime(null)).toBe('ไม่มีข้อมูล');
});

test('formatDayTime is "d เดือนย่อ HH:mm" and formatDate is "d เดือนย่อ พ.ศ." (same style as the date picker)', () => {
  expect(formatDayTime(T)).toBe('3 พ.ย. 14:05');
  expect(formatDate(T)).toBe('3 พ.ย. 2569');
  expect(formatDate('2026-11-02')).toBe('2 พ.ย. 2569');
});

test('formatPercent rounds to whole numbers by default, never shows 0 for missing', () => {
  expect(formatPercent(52.6)).toBe('53%');
  expect(formatPercent(90, 1)).toBe('90.0%');
  expect(formatPercent(null)).toBe('ไม่มีข้อมูล');
});

test('formatAgo gives a short Thai relative time', () => {
  const now = T;
  expect(formatAgo(now - 20_000, now)).toBe('เมื่อสักครู่');
  expect(formatAgo(now - 5 * 60_000, now)).toBe('5 นาทีที่แล้ว');
  expect(formatAgo(now - 3 * 3600_000, now)).toBe('3 ชั่วโมงที่แล้ว');
  expect(formatAgo(now - 2 * 86400_000, now)).toBe('2 วันที่แล้ว');
  expect(formatAgo(null, now)).toBe('ไม่มีข้อมูล');
});

test('formatRange shows the threshold band', () => {
  expect(formatRange(18, 26)).toBe('18.0–26.0 °C');
  expect(formatRange(null, 26)).toBe('ไม่มีข้อมูล');
});

test('formatDurationExact keeps the seconds (rule thresholds must not be rounded: 150 s is not "3 นาที")', () => {
  expect(formatDurationExact(45)).toBe('45 วินาที');
  expect(formatDurationExact(90)).toBe('1 นาที 30 วินาที');
  expect(formatDurationExact(120)).toBe('2 นาที');
  expect(formatDurationExact(150)).toBe('2 นาที 30 วินาที');
  expect(formatDurationExact(3600)).toBe('1 ชั่วโมง');
  expect(formatDurationExact(5430)).toBe('1 ชั่วโมง 30 นาที 30 วินาที');
  expect(formatDurationExact(0)).toBe('0 วินาที');
  expect(formatDurationExact(null)).toBe('ไม่มีข้อมูล');
});

test('formatDuration turns seconds into Thai minutes/hours', () => {
  expect(formatDuration(45)).toBe('45 วินาที');
  expect(formatDuration(180)).toBe('3 นาที');
  expect(formatDuration(5400)).toBe('1 ชม. 30 นาที');
  expect(formatDuration((152 * 60 + 42) * 60)).toBe('6 วัน 8 ชม.');
  expect(formatDuration(null)).toBe('ไม่มีข้อมูล');
});

test('formatTemp formats one decimal with unit', () => {
  expect(formatTemp(24.7)).toBe('24.7 °C');
  expect(formatTemp(24)).toBe('24.0 °C');
});

test('formatTemp(null) is ไม่มีข้อมูล, never 0', () => {
  expect(formatTemp(null)).toBe('ไม่มีข้อมูล');
  expect(formatTemp(undefined)).toBe('ไม่มีข้อมูล');
});

test('formatDateTime uses Buddhist year in Asia/Bangkok', () => {
  // 2026-11-03T07:05:00Z = 14:05 Bangkok
  expect(formatDateTime(Date.UTC(2026, 10, 3, 7, 5))).toBe('3 พ.ย. 2569 14:05');
});

test('roleLabel', () => {
  expect(roleLabel('admin')).toBe('ผู้ดูแลระบบ');
  expect(roleLabel('staff')).toBe('เจ้าหน้าที่');
  expect(roleLabel('viewer')).toBe('ผู้เข้าชม');
});

test('formatEstimate: AC values are estimates with ~ and never a percentage', () => {
  expect(formatEstimate(24.24)).toBe('~24.2 °C');
  expect(formatEstimate(24.25, true)).toBe('~24.3 °C');
  expect(formatEstimate(24.2, false)).toBe('~ ข้อมูลไม่พอ');
  expect(formatEstimate(null)).toBe('ไม่มีข้อมูล');
  expect(formatEstimate(undefined, false)).toBe('ไม่มีข้อมูล');
  expect(ESTIMATE_NOTE).toBe('~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง)');
});

test('plainName drops a role already written in brackets at the end of a name', () => {
  expect(plainName('พี่นุ่น (เจ้าหน้าที่)')).toBe('พี่นุ่น');
  expect(plainName('Admin (ผู้ดูแลระบบ)')).toBe('Admin');
  expect(plainName('สมชาย (ฝ่ายขาย)')).toBe('สมชาย (ฝ่ายขาย)');
  expect(plainName('(เจ้าหน้าที่)')).toBe('(เจ้าหน้าที่)');
});
