import { test, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import Plan2D from './Plan2D.jsx';

const room = { id: 1, name: 'ห้อง', width_m: 23.88, depth_m: 6.31, plan2d_path: null };
const acUnits = [1, 2, 3, 4].map((n) => ({ id: n, code: `AC-${n}`, x_m: 2.985 + (n - 1) * 5.97, y_m: 3.155, est_temp: 24.2, confidence: 0.62 }));
const sensors = [
  { sensorId: 1, name: 'โต๊ะกลาง', x_m: 6, y_m: 3, temp: 27.1, online: true, inRange: false },
  { sensorId: 2, name: 'ประตู', x_m: 12, y_m: 3, temp: 24.0, online: true, inRange: true },
  { sensorId: 3, name: 'ไม่มีพิกัด', x_m: null, y_m: null, temp: 24.0, online: true, inRange: true },
];

beforeEach(() => {
  // jsdom has no canvas; the component must cope.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => vi.restoreAllMocks());

test('renders 4 AC pins and only sensors that have coordinates', () => {
  render(<Plan2D room={room} acUnits={acUnits} sensors={sensors} tMin={18} tMax={26} />);
  expect(screen.getAllByTestId('ac-pin')).toHaveLength(4);
  expect(screen.getAllByTestId('sensor-pin')).toHaveLength(2);
});

test('AC pin shows the estimate with ~ and no confidence percent; its tooltip explains ~', () => {
  render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} />);
  const pin = screen.getAllByTestId('ac-pin')[0];
  expect(within(pin).getByText('AC-1')).toBeInTheDocument();
  expect(within(pin).getByText('~24.2 °C')).toBeInTheDocument();
  expect(pin.textContent).not.toMatch(/%/);
  expect(pin.querySelector('title').textContent).toContain('~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง)');
});

test('AC too far from every sensor shows ~ ข้อมูลไม่พอ instead of a number', () => {
  render(<Plan2D room={room} acUnits={[{ ...acUnits[0], enough: false }]} sensors={[]} tMin={18} tMax={26} />);
  expect(screen.getByTestId('ac-pin').textContent).toContain('~ ข้อมูลไม่พอ');
  expect(screen.getByTestId('ac-pin').textContent).not.toContain('24.2');
});

test('sensor pins keep the measured value without ~', () => {
  render(<Plan2D room={room} acUnits={[]} sensors={sensors} tMin={18} tMax={26} />);
  for (const pin of screen.getAllByTestId('sensor-pin')) expect(pin.textContent).not.toContain('~');
});

test('AC with no estimate shows the short ~ ข้อมูลไม่พอ (never ไม่มีข้อมูล, never 0)', () => {
  render(<Plan2D room={room} acUnits={[{ ...acUnits[0], est_temp: null, confidence: null }]} sensors={[]} tMin={18} tMax={26} />);
  expect(screen.getByTestId('ac-pin').textContent).toContain('~ ข้อมูลไม่พอ');
  expect(screen.getByTestId('ac-pin').textContent).not.toContain('ไม่มีข้อมูล');
  expect(screen.getByTestId('ac-pin').textContent).not.toContain('0.0');
});

test('out-of-range sensor blinks, in-range does not', () => {
  render(<Plan2D room={room} acUnits={[]} sensors={sensors} tMin={18} tMax={26} />);
  const pins = screen.getAllByTestId('sensor-pin');
  expect(pins[0].querySelector('circle').getAttribute('class')).toContain('animate-blink');
  expect(pins[1].querySelector('circle').getAttribute('class') ?? '').not.toContain('animate-blink');
});

test('uses a viewBox in metres', () => {
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} />);
  expect(container.querySelector('svg').getAttribute('viewBox')).toBe('0 0 23.88 6.31');
});

test('editable click converts pixels to metres (centre of 955px = 11.94 m)', () => {
  const onPlace = vi.fn();
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} editable onPlace={onPlace} />);
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
  fireEvent.click(svg, { clientX: 477.5, clientY: 126.2 });
  expect(onPlace).toHaveBeenCalledWith({ x_m: 11.94, y_m: 3.16 });
});

test('while placing, hovering shows a ghost marker and the live x/y in metres', () => {
  const onPointer = vi.fn();
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} editable onPlace={() => {}} onPointer={onPointer} />);
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
  fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 126.2 });
  expect(screen.getByTestId('place-ghost')).toBeInTheDocument();
  expect(onPointer).toHaveBeenLastCalledWith({ x_m: 11.94, y_m: 3.16 });
  fireEvent.pointerLeave(svg);
  expect(screen.queryByTestId('place-ghost')).not.toBeInTheDocument();
  expect(onPointer).toHaveBeenLastCalledWith(null);
});

test('read-only plan shows no ghost on hover', () => {
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} />);
  fireEvent.pointerMove(container.querySelector('svg'), { clientX: 10, clientY: 10 });
  expect(screen.queryByTestId('place-ghost')).not.toBeInTheDocument();
});

test('dragging a sensor reports its live position and calls onMove on release', () => {
  const onMove = vi.fn();
  const onPointer = vi.fn();
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={sensors} tMin={18} tMax={26} draggable onMove={onMove} onPointer={onPointer} />);
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
  fireEvent.pointerDown(screen.getAllByTestId('sensor-pin')[0], { clientX: 240, clientY: 120 });
  fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 126.2 });
  expect(onPointer).toHaveBeenLastCalledWith({ x_m: 11.94, y_m: 3.16 });
  fireEvent.pointerUp(svg);
  expect(onMove).toHaveBeenCalledWith({ kind: 'sensor', id: 1, x_m: 11.94, y_m: 3.16 });
});

test('a drag that is cancelled (tool left mid-drag) does not save', () => {
  const onMove = vi.fn();
  const props = { room, acUnits: [], sensors, tMin: 18, tMax: 26, onMove };
  const { container, rerender } = render(<Plan2D {...props} draggable />);
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
  fireEvent.pointerDown(screen.getAllByTestId('sensor-pin')[0], { clientX: 240, clientY: 120 });
  fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 126.2 });
  rerender(<Plan2D {...props} draggable={false} />);
  fireEvent.pointerUp(svg);
  expect(onMove).not.toHaveBeenCalled();
  // and the pin is drawn back at its saved position
  expect(screen.getAllByTestId('sensor-pin')[0].querySelector('circle').getAttribute('cx')).toBe('6');
});

test('read-only plan ignores clicks', () => {
  const onPlace = vi.fn();
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} onPlace={onPlace} />);
  fireEvent.click(container.querySelector('svg'), { clientX: 10, clientY: 10 });
  expect(onPlace).not.toHaveBeenCalled();
});

const RECT = { left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 };

test('editing mode shows a 1 m grid and metre rulers on both axes; read-only does not', () => {
  const { container, rerender } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} />);
  expect(screen.queryByTestId('grid-1m')).not.toBeInTheDocument();
  expect(screen.queryByTestId('ruler-x')).not.toBeInTheDocument();
  rerender(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} showGrid />);
  const grid = screen.getByTestId('grid-1m');
  // 23.88 x 6.31 m -> inner lines at x = 1..23 and y = 1..6
  expect(grid.querySelectorAll('line[data-axis="x"]')).toHaveLength(23);
  expect(grid.querySelectorAll('line[data-axis="y"]')).toHaveLength(6);
  const rx = screen.getByTestId('ruler-x');
  const ry = screen.getByTestId('ruler-y');
  expect(rx).toHaveTextContent('0');
  expect(rx).toHaveTextContent('23');
  expect(rx).toHaveTextContent('ม.');
  expect(ry).toHaveTextContent('6');
  // the plan itself keeps its metre viewBox so clicks still map to metres
  expect(container.querySelector('svg').getAttribute('viewBox')).toBe('0 0 23.88 6.31');
});

test('draft pins (not saved yet) are drawn with a dashed outline', () => {
  render(
    <Plan2D
      room={room}
      acUnits={[{ ...acUnits[0], draft: true }, acUnits[1]]}
      sensors={[{ ...sensors[0], draft: true }, sensors[1]]}
      tMin={18} tMax={26}
    />,
  );
  const [a1, a2] = screen.getAllByTestId('ac-pin');
  expect(a1).toHaveAttribute('data-draft', 'true');
  expect(a1.querySelector('rect').getAttribute('stroke-dasharray')).toBeTruthy();
  expect(a2).toHaveAttribute('data-draft', 'false');
  expect(a2.querySelector('rect').getAttribute('stroke-dasharray')).toBeNull();
  const [s1] = screen.getAllByTestId('sensor-pin');
  expect(s1.querySelector('circle').getAttribute('stroke-dasharray')).toBeTruthy();
});

test('clicking a pin selects it (not while placing); the selected pin is highlighted', () => {
  const onSelect = vi.fn();
  const onPlace = vi.fn();
  const props = { room, acUnits, sensors, tMin: 18, tMax: 26, onSelect, onPlace };
  const { rerender } = render(<Plan2D {...props} />);
  fireEvent.click(screen.getAllByTestId('ac-pin')[2]);
  expect(onSelect).toHaveBeenCalledWith({ kind: 'ac', id: 3 });
  fireEvent.click(screen.getAllByTestId('sensor-pin')[0]);
  expect(onSelect).toHaveBeenLastCalledWith({ kind: 'sensor', id: 1 });
  rerender(<Plan2D {...props} selected={{ kind: 'ac', id: 3 }} />);
  expect(screen.getAllByTestId('ac-pin')[2]).toHaveAttribute('data-selected', 'true');
  expect(screen.getAllByTestId('ac-pin')[0]).toHaveAttribute('data-selected', 'false');
  // while placing, a click on a pin places instead of selecting
  onSelect.mockClear();
  const { container } = render(<Plan2D {...props} editable />);
  vi.spyOn(container.querySelector('svg'), 'getBoundingClientRect').mockReturnValue(RECT);
  fireEvent.click(within(container).getAllByTestId('ac-pin')[0], { clientX: 100, clientY: 100 });
  expect(onSelect).not.toHaveBeenCalled();
  expect(onPlace).toHaveBeenCalled();
});

test('a drag with the move tool does not also select the pin', () => {
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const { container } = render(<Plan2D room={room} acUnits={[]} sensors={sensors} tMin={18} tMax={26} draggable onMove={onMove} onSelect={onSelect} />);
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(RECT);
  const pin = screen.getAllByTestId('sensor-pin')[0];
  fireEvent.pointerDown(pin, { clientX: 240, clientY: 120 });
  fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 126.2 });
  fireEvent.pointerUp(svg);
  fireEvent.click(pin);
  expect(onMove).toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  // a press without moving is a click: it selects
  fireEvent.pointerDown(pin, { clientX: 240, clientY: 120 });
  fireEvent.pointerUp(svg);
  fireEvent.click(pin);
  expect(onSelect).toHaveBeenCalledWith({ kind: 'sensor', id: 1 });
});

test('a fixed marker shows where the AC being added will go', () => {
  render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} marker={{ x_m: 5, y_m: 2 }} />);
  const m = screen.getByTestId('pending-marker');
  expect(m.querySelector('rect').getAttribute('x')).toBe(String(5 - 0.42));
});

test('noDataReason: the AC label on the plan is the SHORT "~ ข้อมูลไม่พอ"; the reason is written once, small, as the heatmap note', () => {
  render(<Plan2D room={room} acUnits={[{ ...acUnits[0], est_temp: null, confidence: null }]} sensors={[]} noDataReason="ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์" tMin={18} tMax={26} />);
  const label = screen.getByTestId('pin-label').textContent;
  expect(label).toBe('~ ข้อมูลไม่พอ');
  expect(screen.getAllByText('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์')).toHaveLength(1); // the heatmap note only
  expect(screen.queryByTestId('heat-note')).toHaveTextContent('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์');
});

test('g4 the "no heatmap" note is Thai and never sits under a pin: a pin at the bottom wall moves it to the top, pins on both walls leave it out', () => {
  const noteText = 'ยังไม่มีข้อมูลแผนที่ความร้อน';
  const bottomAc = { id: 9, code: 'AC-B', x_m: room.width_m / 2, y_m: room.depth_m - 0.1, est_temp: 24.2, confidence: 0.6 };
  const { unmount } = render(<Plan2D room={room} acUnits={[]} sensors={[]} tMin={18} tMax={26} planPx={900} />);
  expect(screen.getByTestId('heat-note')).toHaveTextContent(noteText);
  expect(screen.queryByText(/heatmap/)).not.toBeInTheDocument();
  expect(Number(screen.getByTestId('heat-note').getAttribute('y'))).toBeGreaterThan(room.depth_m / 2); // free plan: bottom
  unmount();
  const { unmount: u2 } = render(<Plan2D room={room} acUnits={[bottomAc]} sensors={[]} tMin={18} tMax={26} planPx={900} />);
  expect(Number(screen.getByTestId('heat-note').getAttribute('y'))).toBeLessThan(room.depth_m / 2); // moved to the top wall
  u2();
  const topSensor = { sensorId: 7, name: 'บน', x_m: room.width_m / 2, y_m: 0, temp: 24, online: true, inRange: true };
  render(<Plan2D room={room} acUnits={[bottomAc]} sensors={[topSensor]} tMin={18} tMax={26} planPx={900} />);
  expect(screen.queryByTestId('heat-note')).not.toBeInTheDocument(); // no free wall: left out (the cards list has the reason)
});

test('labels are sized in SCREEN pixels, not plan units: the same label is the same px on a small and a big room', () => {
  const small = { ...room, width_m: 6, depth_m: 4 };
  const { unmount } = render(<Plan2D room={small} acUnits={[]} sensors={[{ sensorId: 1, name: 'ก', x_m: 3, y_m: 2, temp: 24, online: true, inRange: true }]} tMin={18} tMax={26} planPx={600} />);
  const fSmall = Number(screen.getByTestId('pin-label').getAttribute('font-size'));
  unmount();
  render(<Plan2D room={room} acUnits={[]} sensors={[{ sensorId: 1, name: 'ก', x_m: 3, y_m: 2, temp: 24, online: true, inRange: true }]} tMin={18} tMax={26} planPx={600} />);
  const fBig = Number(screen.getByTestId('pin-label').getAttribute('font-size'));
  // font in metres x pixels per metre = the on-screen size: equal (12 px) whatever the room size
  expect(fSmall * (600 / small.width_m)).toBeCloseTo(12, 5);
  expect(fBig * (600 / room.width_m)).toBeCloseTo(12, 5);
});

test('desktop: overlapping labels are hidden too (pins stay), like on a phone', () => {
  const crowded = [
    { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 5, y_m: 3, est_temp: 24.2, confidence: 0.6 },
    { id: 2, code: 'AC-2', name: 'แอร์ 2', x_m: 5.3, y_m: 3, est_temp: 24.4, confidence: 0.6 },
  ];
  render(<Plan2D room={room} acUnits={crowded} sensors={[]} tMin={18} tMax={26} planPx={300} />);
  expect(screen.getAllByTestId('ac-pin')).toHaveLength(2);
  expect(screen.getAllByTestId('pin-label')).toHaveLength(1);
});

test('noDataReason never hides a real estimate', () => {
  render(<Plan2D room={room} acUnits={acUnits.slice(0, 1)} sensors={[]} noDataReason="ห้องนี้ยังไม่มีเซนเซอร์" tMin={18} tMax={26} />);
  expect(screen.getByTestId('ac-pin').textContent).toContain('~24.2 °C');
});

// ---- t8: phone layout ---------------------------------------------------------------------------------
test('compact: zoom +/- controls scale the plan width and clamp; reset returns to 100%', () => {
  const { container } = render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} compact />);
  const zoomBox = screen.getByTestId('plan-zoom-inner');
  expect(zoomBox.style.width).toBe('100%');
  expect(screen.getByRole('button', { name: 'ซูมออก' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' }));
  expect(parseFloat(zoomBox.style.width)).toBeGreaterThan(100);
  expect(screen.getByTestId('plan-zoom-level')).not.toHaveTextContent('100%');
  fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' }));
  fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' }));
  fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' }));
  fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' }));
  expect(screen.getByRole('button', { name: 'ซูมเข้า' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'ดูทั้งผัง' }));
  expect(zoomBox.style.width).toBe('100%');
  // the metre viewBox is untouched so clicks still map to metres
  expect(container.querySelector('svg').getAttribute('viewBox')).toBe('0 0 23.88 6.31');
});

test('not compact: no zoom controls', () => {
  render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} />);
  expect(screen.queryByRole('button', { name: 'ซูมเข้า' })).not.toBeInTheDocument();
  expect(screen.queryByTestId('plan-zoom-inner')).not.toBeInTheDocument();
});

test('compact: overlapping labels are hidden (pins stay), fewer labels than pins', () => {
  const crowded = [1, 2, 3, 4].map((n) => ({ id: n, code: `AC-${n}`, x_m: 2 + n * 0.8, y_m: 3, est_temp: 24.2 }));
  render(<Plan2D room={room} acUnits={crowded} sensors={[]} tMin={18} tMax={26} compact />);
  expect(screen.getAllByTestId('ac-pin')).toHaveLength(4);
  const labels = screen.getAllByTestId('pin-label');
  expect(labels.length).toBeGreaterThan(0);
  expect(labels.length).toBeLessThan(4);
});

test('compact: well-spaced labels all stay, and labels never show a % figure', () => {
  render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} compact />);
  const labels = screen.getAllByTestId('pin-label');
  expect(labels).toHaveLength(4);
  expect(labels[0]).toHaveTextContent('~24.2 °C');
  for (const l of labels) expect(l.textContent).not.toMatch(/%/);
});

test('compact: every AC box always shows its code, even when its value label is hidden', () => {
  const crowded = [1, 2, 3, 4].map((n) => ({ id: n, code: `AC-${n}`, x_m: 2 + n * 0.8, y_m: 3, est_temp: 24.2 }));
  render(<Plan2D room={room} acUnits={crowded} sensors={[]} tMin={18} tMax={26} compact />);
  expect(screen.getAllByTestId('pin-label').length).toBeLessThan(4);
  screen.getAllByTestId('ac-pin').forEach((pin, i) => {
    expect(pin.querySelector('[data-testid="ac-code"]')).toHaveTextContent(`AC-${i + 1}`);
  });
});

test('compact: a label near the plan edge is shifted inside the viewBox', () => {
  const edge = [{ id: 1, code: 'AC-1', x_m: 0.4, y_m: 3, est_temp: 24.2 }];
  render(<Plan2D room={room} acUnits={edge} sensors={[]} tMin={18} tMax={26} compact />);
  const label = screen.getByTestId('pin-label');
  expect(parseFloat(label.getAttribute('x'))).toBeGreaterThan(0.4); // moved right so '~24.2 °C' is not cut off
});

test('compact: two-finger pinch on the plan zooms it (clamped), one finger does not', () => {
  render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} compact />);
  const inner = screen.getByTestId('plan-zoom-inner');
  const scroller = inner.parentElement;
  const t = (x, y) => ({ clientX: x, clientY: y });
  fireEvent.touchStart(scroller, { touches: [t(100, 100), t(200, 100)] });
  fireEvent.touchMove(scroller, { touches: [t(50, 100), t(250, 100)] }); // distance 100 → 200
  expect(parseFloat(inner.style.width)).toBeCloseTo(200, 0);
  fireEvent.touchMove(scroller, { touches: [t(0, 100), t(1000, 100)] }); // huge → clamped to max
  expect(parseFloat(inner.style.width)).toBe(400);
  fireEvent.touchEnd(scroller, { touches: [t(0, 100)] });
  fireEvent.touchMove(scroller, { touches: [t(100, 100), t(110, 100)] }); // pinch ended: ignored
  expect(parseFloat(inner.style.width)).toBe(400);
  // one finger never zooms
  fireEvent.click(screen.getByRole('button', { name: 'ดูทั้งผัง' }));
  fireEvent.touchStart(scroller, { touches: [t(100, 100)] });
  fireEvent.touchMove(scroller, { touches: [t(300, 100)] });
  expect(inner.style.width).toBe('100%');
});

describe('AC kind icons', () => {
  const wallAc = { id: 9, code: 'AC-W', x_m: 0, y_m: 3, est_temp: 24.2, confidence: 0.6, kind: 'wall', facing_deg: 0, mount_height_m: 2.2 };

  test('cassette keeps the square icon; wall AC is a thin bar flush with the wall plus an airflow arrow', () => {
    render(<Plan2D room={room} acUnits={[acUnits[0], wallAc]} sensors={[]} tMin={18} tMax={26} />);
    const [cassette, wall] = screen.getAllByTestId('ac-pin');
    expect(cassette.querySelector('[data-testid="ac-icon-cassette"]')).not.toBeNull();
    expect(cassette.querySelector('[data-testid="ac-icon-wall"]')).toBeNull();
    const bar = wall.querySelector('[data-testid="ac-icon-wall"]');
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('width')).toBe('0.22');
    expect(bar.getAttribute('height')).toBe('0.9');
    expect(bar.getAttribute('x')).toBe('0');
    expect(wall.querySelector('[data-testid="ac-wall-arrow"]')).not.toBeNull();
    expect(wall.querySelector('[data-testid="ac-icon-cassette"]')).toBeNull();
  });

  test('wall AC keeps the code and the ~X °C label', () => {
    render(<Plan2D room={room} acUnits={[wallAc]} sensors={[]} tMin={18} tMax={26} />);
    const pin = screen.getByTestId('ac-pin');
    expect(pin.textContent).toContain('AC-W');
    expect(pin.textContent).toContain('~24.2 °C');
  });

  test('dragging a wall AC snaps it to the nearest wall (live) and onMove reports position + facing', () => {
    const onMove = vi.fn();
    const { container } = render(<Plan2D room={room} acUnits={[wallAc]} sensors={[]} tMin={18} tMax={26} draggable onMove={onMove} />);
    const svg = container.querySelector('svg');
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
    fireEvent.pointerDown(screen.getByTestId('ac-pin'), { clientX: 2, clientY: 120 });
    // 477.5 px = 11.94 m across, y 10 px = 0.25 m: nearest wall is the top one
    fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 10 });
    expect(screen.getByTestId('ac-icon-wall').getAttribute('width')).toBe('0.9'); // now a horizontal bar on the top wall
    fireEvent.pointerUp(svg);
    expect(onMove).toHaveBeenCalledWith({ kind: 'ac', id: 9, x_m: 11.94, y_m: 0, facing_deg: 90 });
  });

  test('dragging a cassette is not snapped and sends no facing', () => {
    const onMove = vi.fn();
    const { container } = render(<Plan2D room={room} acUnits={[acUnits[0]]} sensors={[]} tMin={18} tMax={26} draggable onMove={onMove} />);
    const svg = container.querySelector('svg');
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
    fireEvent.pointerDown(screen.getByTestId('ac-pin'), { clientX: 100, clientY: 120 });
    fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 126.2 });
    fireEvent.pointerUp(svg);
    expect(onMove).toHaveBeenCalledWith({ kind: 'ac', id: 1, x_m: 11.94, y_m: 3.16 });
  });
});

test('a switched-off sensor stays on the plan as a grey pin labelled "ปิดใช้" (no temperature)', () => {
  const off = { sensorId: 7, name: 'ส่งซ่อม', state: 'disabled', x_m: 9, y_m: 3, temp: null, online: false, inRange: null };
  render(<Plan2D room={room} acUnits={[]} sensors={[off]} tMin={18} tMax={26} />);
  const pin = screen.getByTestId('sensor-pin');
  expect(pin.textContent).toContain('ส่งซ่อม ปิดใช้');
  expect(pin.textContent).not.toContain('ออฟไลน์');
  expect(pin.querySelector('circle').getAttribute('fill')).toBe('#94a3b8');
});

test('compact: a sensor label is the value only (the name is in the cards), not name + value', () => {
  const s = [{ sensorId: 1, name: 'โต๊ะกลางยาวมาก', x_m: 10, y_m: 3, y: 3, temp: 24.2, online: true, inRange: true }];
  render(<Plan2D room={room} acUnits={[]} sensors={s} tMin={18} tMax={26} compact />);
  const label = screen.getByTestId('pin-label');
  expect(label).toHaveTextContent('24.2 °C');
  expect(label.textContent).not.toMatch(/โต๊ะกลาง/);
});

test('a sensor pin always carries its name and value in a hover title, even when its on-plan label is hidden or shortened', () => {
  const s = [{ sensorId: 1, name: 'โต๊ะกลาง', x_m: 3, y_m: 2, temp: 24, online: true, inRange: true }];
  render(<Plan2D room={room} acUnits={[]} sensors={s} tMin={18} tMax={26} />);
  expect(screen.getByTestId('sensor-pin').querySelector('title').textContent).toBe('โต๊ะกลาง: 24.0 °C');
});

test('a label never sits on top of another pin: a sensor circle on an AC value label moves it above the box, an AC box hides a sensor label', () => {
  const r = { id: 1, name: 'ห้อง', width_m: 10, depth_m: 6, plan2d_path: null };
  const ac = { id: 1, code: 'AC-1', x_m: 3, y_m: 3, est_temp: 24.2 };
  // a sensor standing right under the AC (where the value label goes)
  const s = { sensorId: 1, name: 'เซนเซอร์', x_m: 3, y_m: 3.6, temp: 24, online: true, inRange: true };
  render(<Plan2D room={r} acUnits={[ac]} sensors={[s]} tMin={18} tMax={26} planPx={900} />);
  const acLabel = screen.getAllByTestId('pin-label').find((l) => l.textContent.includes('~24.2'));
  expect(acLabel).toBeTruthy();
  expect(Number(acLabel.getAttribute('y'))).toBeLessThan(3 - 0.42 + 0.01); // above the AC box
  // no label's box covers the AC box or the circle
  for (const l of screen.getAllByTestId('pin-label')) {
    if (l === acLabel) continue;
    const y = Number(l.getAttribute('y'));
    const x = Number(l.getAttribute('x'));
    const onBox = Math.abs(x - 3) < 1 && y > 2.58 && y < 3.42 + 0.1;
    expect(onBox).toBe(false);
  }
});

test('a value label under an AC box clears the box border, Thai tone marks included (no "ไม่" mark touching the border)', () => {
  const r = { id: 1, name: 'ห้อง', width_m: 10, depth_m: 6, plan2d_path: null };
  render(<Plan2D room={r} acUnits={[{ id: 1, code: 'AC-1', x_m: 5, y_m: 3, est_temp: null }]} sensors={[]} tMin={18} tMax={26} planPx={1200} />);
  const label = screen.getByTestId('pin-label');
  const font = Number(label.getAttribute('font-size'));
  const baseline = Number(label.getAttribute('y'));
  // Thai tone marks reach ~1.3 font above the baseline; the box border (selected: 0.12 wide) reaches 0.42 + 0.06 below the centre
  expect(baseline - font * 1.3).toBeGreaterThanOrEqual(3 + 0.42 + 0.06 - 1e-9);
});

// ---- g4 B1: pins and labels at the walls (real room: ITSC Corner Co-Working 23.88 × 4 m-ish) ---------------
describe('pins at the walls', () => {
  const wallRoom = { id: 1, name: 'ห้อง', width_m: 23.88, depth_m: 4.2, plan2d_path: null };
  const at = (x_m, y_m, extra = {}) => ({ sensorId: 9, name: 'เคาน์เตอร์', x_m, y_m, temp: 24.3, online: true, inRange: true, ...extra });
  const labelsOf = () => screen.getAllByTestId('sensor-pin').map((p) => within(p).queryByTestId('pin-label'));

  test('sensor at y=0 has a pin-label that sits inside the plan (below the pin)', () => {
    render(<Plan2D room={wallRoom} acUnits={[]} sensors={[at(5.3, 0)]} tMin={18} tMax={26} planPx={900} />);
    const label = labelsOf()[0];
    expect(label).not.toBeNull();
    expect(label.textContent).toContain('24.3');
    expect(Number(label.getAttribute('y'))).toBeGreaterThan(0.25); // under the circle, not above the top wall
  });

  test('sensor at the top / left / right / bottom wall: circle fully inside the viewBox, label inside the plan', () => {
    for (const [x, y] of [[5.3, 0], [0, 2], [23.88, 2], [10, 4.2], [0, 0]]) {
      const { unmount } = render(<Plan2D room={wallRoom} acUnits={[]} sensors={[at(x, y)]} tMin={18} tMax={26} planPx={900} />);
      const c = screen.getByTestId('sensor-pin').querySelector('circle');
      expect(Number(c.getAttribute('cx'))).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(Number(c.getAttribute('cx'))).toBeLessThanOrEqual(23.88 - 0.25 + 1e-9);
      expect(Number(c.getAttribute('cy'))).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(Number(c.getAttribute('cy'))).toBeLessThanOrEqual(4.2 - 0.25 + 1e-9);
      expect(labelsOf()[0], `label for (${x},${y})`).not.toBeNull();
      expect(Number(labelsOf()[0].getAttribute('y'))).toBeGreaterThan(0);
      expect(Number(labelsOf()[0].getAttribute('y'))).toBeLessThan(4.2);
      unmount();
    }
  });

  test('ceiling AC at the bottom wall keeps its estimate label inside the plan (moved above the box)', () => {
    const ac = { id: 7, code: 'AC-7', x_m: 10, y_m: 4.2, est_temp: 24.2, confidence: 0.6 };
    render(<Plan2D room={wallRoom} acUnits={[ac]} sensors={[]} tMin={18} tMax={26} planPx={900} />);
    const label = within(screen.getByTestId('ac-pin')).getByTestId('pin-label');
    expect(label.textContent).toBe('~24.2 °C');
    expect(Number(label.getAttribute('y'))).toBeLessThan(4.2);
    const box = screen.getByTestId('ac-icon-cassette');
    expect(Number(box.getAttribute('y')) + Number(box.getAttribute('height'))).toBeLessThanOrEqual(4.2 + 1e-9);
  });
});

// ---- g4 part 2.4: wide room on a phone ---------------------------------------------------------------------
describe('compact plan of a long flat room', () => {
  let widthSpy;
  beforeEach(() => {
    widthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(358);
  });
  afterEach(() => widthSpy.mockRestore());

  test('opens zoomed in (200%) so pins are readable, "ทั้งผัง" goes back to the whole plan, and a manual zoom is not overridden', () => {
    render(<Plan2D room={room} acUnits={acUnits} sensors={[]} tMin={18} tMax={26} compact />);
    expect(screen.getByTestId('plan-zoom-level')).toHaveTextContent('200%');
    expect(screen.getByTestId('plan-zoom-inner').style.width).toBe('200%');
    fireEvent.click(screen.getByRole('button', { name: 'ดูทั้งผัง' }));
    expect(screen.getByTestId('plan-zoom-level')).toHaveTextContent('100%');
  });

  test('g4 zoomed out below the opening zoom ("ทั้งผัง"): pins only, no value labels piling on the AC boxes; zooming in brings them back', () => {
    const sens = [{ sensorId: 1, name: 'ก', x_m: 6, y_m: 3, temp: 27.1, online: true, inRange: false }];
    render(<Plan2D room={room} acUnits={acUnits} sensors={sens} tMin={18} tMax={26} compact />);
    expect(screen.getAllByTestId('pin-label').length).toBeGreaterThan(0); // opening zoom (200%)
    fireEvent.click(screen.getByRole('button', { name: 'ดูทั้งผัง' }));
    expect(screen.queryAllByTestId('pin-label')).toHaveLength(0);
    expect(screen.getAllByTestId('ac-pin')).toHaveLength(4); // the pins and AC codes stay
    expect(screen.getAllByTestId('sensor-pin')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' })); // 150%: still below the opening zoom
    expect(screen.queryAllByTestId('pin-label')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'ซูมเข้า' })); // 200%
    expect(screen.getAllByTestId('pin-label').length).toBeGreaterThan(0);
  });

  test('a room that is already tall enough opens at 100%', () => {
    render(<Plan2D room={{ ...room, width_m: 8, depth_m: 6 }} acUnits={[]} sensors={[]} tMin={18} tMax={26} compact />);
    expect(screen.getByTestId('plan-zoom-level')).toHaveTextContent('100%');
  });
});
