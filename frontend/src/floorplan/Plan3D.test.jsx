import { test, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import Plan3D, { pickSceneMode, hasWebGL } from './Plan3D.jsx';

afterEach(() => vi.restoreAllMocks());

test('a room with a .glb model uses it, even if a builtin scene is also set', () => {
  expect(pickSceneMode({ model3d_path: 'abc.glb', builtin_scene: 'co_working' })).toBe('glb');
});

test('builtin_scene co_working is used when there is no model', () => {
  expect(pickSceneMode({ model3d_path: null, builtin_scene: 'co_working' })).toBe('co_working');
});

test('otherwise the scene is auto-generated from the room size', () => {
  expect(pickSceneMode({ model3d_path: null, builtin_scene: null })).toBe('auto');
  expect(pickSceneMode({})).toBe('auto');
});

test('hasWebGL is false when no GL context can be created', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  expect(hasWebGL()).toBe(false);
});

test('without WebGL the Thai fallback message is shown and onUnsupported fires', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const onUnsupported = vi.fn();
  render(
    <Plan3D
      room={{ id: 1, width_m: 23.88, depth_m: 6.31, height_m: 3.2 }}
      acUnits={[]} sensors={[]} heatmap={null} tMin={18} tMax={26}
      onUnsupported={onUnsupported}
    />,
  );
  expect(screen.getByText('เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D')).toBeInTheDocument();
  expect(onUnsupported).toHaveBeenCalled();
});

test('3D AC label shows ~estimate (no %), ~ ข้อมูลไม่พอ when too far, ไม่มีข้อมูล without an estimate', async () => {
  const { acLabelText } = await import('./Plan3D.jsx');
  expect(acLabelText({ code: 'AC-1', est_temp: 24.24, confidence: 0.62 })).toBe('AC-1 ~24.2 °C');
  expect(acLabelText({ code: 'AC-2', est_temp: 24.24, confidence: 0.1, enough: false })).toBe('AC-2 ~ ข้อมูลไม่พอ');
  expect(acLabelText({ code: 'AC-3', est_temp: null })).toBe('AC-3 ไม่มีข้อมูล');
});

test('3D AC label shows the no-data reason instead of ไม่มีข้อมูล, but never hides an estimate', async () => {
  const { acLabelText } = await import('./Plan3D.jsx');
  // the long reason is for the cards / detail panel; on the plan itself the label stays short
  expect(acLabelText({ code: 'AC-3', est_temp: null }, 'ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์')).toBe('AC-3 ~ ข้อมูลไม่พอ');
  expect(acLabelText({ code: 'AC-1', est_temp: 24.24 }, 'ห้องนี้ยังไม่มีเซนเซอร์')).toBe('AC-1 ~24.2 °C');
});

// ---- t8 fix round -----------------------------------------------------------------------------------------
test('compact sensor label shows the first 6 characters of the name so it matches a card', async () => {
  const { shortName } = await import('./Plan3D.jsx');
  expect(shortName('โต๊ะกลางห้องประชุม')).toBe([...'โต๊ะกลางห้องประชุม'].slice(0, 6).join(''));
  expect(shortName('S1')).toBe('S1');
  expect(shortName(null)).toBe('');
});

test('overlapping 3D labels are hidden on phones: AC labels win over sensor labels, later overlapping ones are hidden', async () => {
  const { hideOverlapping3dLabels } = await import('./Plan3D.jsx');
  const root = document.createElement('div');
  const mk = (testid, rect) => {
    const el = document.createElement('div');
    el.dataset.testid = testid;
    el.setAttribute('data-label3d', '');
    el.getBoundingClientRect = () => ({ ...rect, right: rect.left + 40, bottom: rect.top + 14 });
    root.appendChild(el);
    return el;
  };
  const sensor = mk('sensor-label-3d', { left: 10, top: 10 }); // DOM order: sensor first ...
  const ac = mk('ac-label-3d', { left: 20, top: 12 }); // ... but the AC label has priority
  const far = mk('sensor-label-3d', { left: 200, top: 10 });
  hideOverlapping3dLabels(root);
  expect(ac.style.visibility).toBe('');
  expect(sensor.style.visibility).toBe('hidden');
  expect(far.style.visibility).toBe('');
  // the camera moved: they no longer overlap → shown again
  sensor.getBoundingClientRect = () => ({ left: 100, top: 100, right: 140, bottom: 114 });
  hideOverlapping3dLabels(root);
  expect(sensor.style.visibility).toBe('');
  expect(() => hideOverlapping3dLabels(null)).not.toThrow();
});
