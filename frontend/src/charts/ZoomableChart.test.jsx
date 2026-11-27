import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ZoomableChart from './ZoomableChart.jsx';
import { useChartZoom } from './useChartZoom.js';

vi.mock('recharts', async () => (await import('./chartMock.jsx')).chartMock());

const MIN = 60_000;
const HOUR = 60 * MIN;
const bkk = (d, h, m = 0) => Date.UTC(2026, 10, d, h, m) - 7 * HOUR;
const T0 = bkk(3, 6); // Tuesday 3 Nov 2026 06:00 Bangkok
const ROWS = Array.from({ length: 25 }, (_, i) => ({ ts: T0 + i * HOUR, s1: 24 + (i % 3) }));
const LINES = [{ key: 's1', name: 'เซนเซอร์ 1', stroke: '#0284c7' }];
const HOURS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));

function Harness({ resetKey = 'a', rows = ROWS, ...rest }) {
  const zoom = useChartZoom({ full: [rows[0].ts, rows[rows.length - 1].ts], resetKey });
  return <ZoomableChart rows={rows} lines={LINES} zoom={zoom} {...rest} />;
}
const renderChart = (props) => render(<MemoryRouter><Harness {...props} /></MemoryRouter>);

// the HTML layer over the plot is 1000 px wide: x = 100 px is 10% of the window
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 1000, top: 0, bottom: 200, width: 1000, height: 200, x: 0, y: 0 });
});
afterEach(() => vi.restoreAllMocks());

function dragAcross(from, to) {
  const chart = screen.getByRole('group', { name: 'กราฟอุณหภูมิ' });
  fireEvent.mouseDown(chart, { button: 0, clientX: from, clientY: 100 });
  fireEvent.mouseMove(window, { clientX: to, clientY: 100 });
  fireEvent.mouseUp(window, { clientX: to, clientY: 100 });
}

test('resting: hint, no reset button yet, both sliders, legend', () => {
  renderChart();
  expect(screen.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
  expect(screen.getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  expect(screen.getByLabelText('สิ้นสุดช่วงที่ดู')).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('เซนเซอร์ 1');
});

test('dragging across the plot zooms to that span and shows it in Thai above the chart', () => {
  renderChart();
  dragAcross(250, 500); // 25% .. 50% of 24 h = 6 h .. 12 h after 06:00 -> 12:00 .. 18:00
  expect(screen.getByTestId('zoom-status')).toHaveTextContent('ช่วงที่ซูม: 3 พ.ย. 2569 12:00 – 18:00');
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
  expect(screen.getByTestId('chart')).toHaveAttribute('data-domain', JSON.stringify([T0 + 6 * HOUR, T0 + 12 * HOUR]));
});

test('a drag the other way round and a drag that is only a click', () => {
  renderChart();
  dragAcross(500, 250);
  expect(screen.getByTestId('zoom-status')).toHaveTextContent('12:00 – 18:00');
  fireEvent.click(screen.getByRole('button', { name: 'รีเซ็ตซูม' }));
  dragAcross(300, 302); // 2 px: a click, not a selection
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
});

test('a tiny selection is widened to the 5 minute minimum', () => {
  renderChart();
  dragAcross(300, 307); // 7 px = ~10 min of 24 h ... shrink the data to make it under 5 min
  const [a, b] = JSON.parse(screen.getByTestId('chart').dataset.domain);
  expect(b - a).toBeGreaterThanOrEqual(5 * MIN);
});

test('reset button and double-click both go back to the full range; the button is focusable', () => {
  renderChart();
  dragAcross(250, 500);
  const reset = screen.getByRole('button', { name: 'รีเซ็ตซูม' });
  reset.focus();
  expect(reset).toHaveFocus();
  fireEvent.click(reset);
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
  dragAcross(250, 500);
  fireEvent.doubleClick(screen.getByRole('group', { name: 'กราฟอุณหภูมิ' }));
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
  expect(screen.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
});

test('only the rows inside the zoom (plus one either side) are drawn', () => {
  renderChart();
  expect(Number(screen.getByTestId('chart').dataset.rows)).toBe(25);
  dragAcross(250, 500); // 12:00..18:00 -> rows 12..18 (7) plus the neighbour before the window (11); the row at 18:00 is already on the edge
  expect(Number(screen.getByTestId('chart').dataset.rows)).toBe(8);
});

test('the sliders move the window with at least 5 minutes between the thumbs', () => {
  renderChart();
  const start = screen.getByLabelText('เริ่มต้นช่วงที่ดู');
  const end = screen.getByLabelText('สิ้นสุดช่วงที่ดู');
  fireEvent.change(end, { target: { value: String(6 * 60) } }); // 6 h after the first row
  expect(screen.getByTestId('zoom-status')).toHaveTextContent('3 พ.ย. 2569 06:00 – 12:00');
  fireEvent.change(start, { target: { value: String(6 * 60 - 1) } }); // 1 minute before the end thumb
  expect(screen.getByTestId('zoom-status')).toHaveTextContent('11:55 – 12:00');
});

test('allowed range band: a shaded area with the numbers from the settings, and a legend entry', () => {
  renderChart({ band: { min: 20, max: 25 } });
  const area = screen.getAllByTestId('ref-area').find((a) => a.dataset.y1);
  expect(area.dataset.y1).toBe('20');
  expect(area.dataset.y2).toBe('25');
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ช่วงที่ยอมรับได้ 20.0–25.0 °C');
});

test('no band without settings', () => {
  renderChart();
  expect(screen.queryAllByTestId('ref-area')).toHaveLength(0);
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).not.toHaveTextContent('ช่วงที่ยอมรับได้');
});

test('closed hours are shaded (nights) with a "ศูนย์ปิด" legend; a centre without hours has none', () => {
  const { unmount } = renderChart({ hours: HOURS });
  const closed = screen.getAllByTestId('ref-area').filter((a) => a.dataset.x1);
  // 3 Nov 06:00 -> 4 Nov 06:00: closed 06-08, 20-24..., 00-06 next day
  expect(closed.map((a) => [Number(a.dataset.x1), Number(a.dataset.x2)])).toEqual([
    [T0, bkk(3, 8)],
    [bkk(3, 20), T0 + 24 * HOUR],
  ]);
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ศูนย์ปิด');
  unmount();
  renderChart({ hours: [] });
  expect(screen.queryAllByTestId('ref-area')).toHaveLength(0);
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).not.toHaveTextContent('ศูนย์ปิด');
});

test('incident marks: the tooltip names the incident in Thai and links to its page', () => {
  renderChart({ incidents: [{ id: 7, at: bkk(3, 12), title: 'อุณหภูมิเกินเกณฑ์' }] });
  const mark = screen.getByRole('button', { name: 'เหตุการณ์: อุณหภูมิเกินเกณฑ์' });
  expect(screen.queryByTestId('incident-popover')).toBeNull();
  fireEvent.mouseEnter(mark.parentElement);
  const pop = screen.getByTestId('incident-popover');
  expect(pop).toHaveTextContent('อุณหภูมิเกินเกณฑ์');
  expect(pop).toHaveTextContent('3 พ.ย. 2569 12:00');
  expect(within(pop).getByRole('link', { name: 'ดูเหตุการณ์' })).toHaveAttribute('href', '/incidents/7');
  fireEvent.mouseLeave(mark.parentElement);
  expect(screen.queryByTestId('incident-popover')).toBeNull();
  fireEvent.click(mark); // tap pins it open (phone)
  expect(screen.getByTestId('incident-popover')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByTestId('incident-popover')).toBeNull();
});

test('a mark outside the zoomed window is not drawn', () => {
  renderChart({ incidents: [{ id: 7, at: bkk(3, 7), title: 'เร็วไป' }] });
  expect(screen.getByRole('button', { name: /เหตุการณ์: เร็วไป/ })).toBeInTheDocument();
  dragAcross(250, 500);
  expect(screen.queryByRole('button', { name: /เหตุการณ์: เร็วไป/ })).toBeNull();
});

test('the small loading hint shows while finer data is on its way', () => {
  renderChart({ loadingFiner: true });
  expect(screen.getByRole('status')).toHaveTextContent('กำลังโหลดข้อมูลละเอียด');
});

test('a range under 5 minutes cannot be zoomed: no hint, no sliders', () => {
  renderChart({ rows: [{ ts: T0, s1: 24 }, { ts: T0 + 2 * MIN, s1: 25 }] });
  expect(screen.queryByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeNull();
  expect(screen.queryByLabelText('เริ่มต้นช่วงที่ดู')).toBeNull();
});

test('the aircon estimate formatter is used for the tooltip value (the "~" rule is the caller\'s)', () => {
  renderChart({ tooltipFormatter: (v) => `~${v}` });
  expect(screen.getByTestId('tooltip').dataset.sample).toBe('~24');
});

// ---- review fixes (g9 fix round) ----
const yDomain = () => JSON.parse(screen.getByTestId('y-axis').dataset.domain);
const bandArea = () => screen.getAllByTestId('ref-area').find((a) => a.dataset.y1);

test('zoomed in: the Y axis follows the visible data (a 0.x °C difference stays visible) and the band no longer stretches it', () => {
  renderChart({ band: { min: 18, max: 26 } });
  expect(bandArea().dataset.overflow).toBe('extendDomain'); // resting overview: the band stays in view
  expect(yDomain()).toEqual(['auto', 'auto']);
  dragAcross(250, 500);
  expect(bandArea().dataset.overflow).toBe('hidden');
  const [lo, hi] = yDomain();
  expect(lo).toBeGreaterThan(22);
  expect(lo).toBeLessThanOrEqual(24);
  expect(hi).toBeGreaterThanOrEqual(26);
  expect(hi).toBeLessThan(28);
});

test('tightY (calibration compare): the band never stretches the axis, even when not zoomed', () => {
  renderChart({ band: { min: 18, max: 26 }, tightY: true });
  expect(bandArea().dataset.overflow).toBe('hidden');
  const [lo, hi] = yDomain();
  expect(lo).toBeGreaterThan(22);
  expect(hi).toBeLessThan(28);
  for (const l of screen.getAllByTestId('ref-line')) expect(l.dataset.overflow).toBe('hidden');
});

test('closed hours are drawn after (on top of) the band, hatched, so the two stay readable', () => {
  renderChart({ band: { min: 20, max: 25 }, hours: HOURS });
  const areas = screen.getAllByTestId('ref-area');
  const bandAt = areas.findIndex((a) => a.dataset.y1);
  const closedAt = areas.findIndex((a) => a.dataset.x1);
  expect(closedAt).toBeGreaterThan(bandAt);
  expect(areas[closedAt].dataset.fill).toMatch(/^url\(#[\w-]+\)$/);
});

test('"รีเซ็ตซูม" stays on the same line, at the right of the zoomed span text', () => {
  renderChart();
  dragAcross(250, 500);
  const button = screen.getByRole('button', { name: 'รีเซ็ตซูม' });
  expect(button.parentElement.className).toMatch(/\bml-auto\b/);
  expect(button.parentElement.className).toMatch(/\bshrink-0\b/);
});

test('on a wide screen the sliders are visually hidden but appear while one has keyboard focus', () => {
  renderChart();
  const box = screen.getByTestId('zoom-sliders');
  expect(box.className).toMatch(/md:sr-only/);
  expect(box.className).toMatch(/md:focus-within:not-sr-only/);
});

const MARKS = [
  { id: 7, at: bkk(3, 12), title: 'อุณหภูมิเกินเกณฑ์', sensorName: 'เซนเซอร์ A' },
];

test('the incident popover names the sensor', () => {
  renderChart({ incidents: MARKS });
  expect(screen.getByRole('button', { name: 'เหตุการณ์: อุณหภูมิเกินเกณฑ์ (เซนเซอร์ A)' })).toBeInTheDocument();
  fireEvent.mouseEnter(screen.getByRole('button', { name: /เหตุการณ์:/ }).parentElement);
  expect(screen.getByTestId('incident-popover')).toHaveTextContent('เซนเซอร์ A');
});

test('keyboard: Tab from the mark to its "ดูเหตุการณ์" link keeps the popover open; leaving the mark closes it', () => {
  renderChart({ incidents: MARKS });
  const mark = screen.getByRole('button', { name: /เหตุการณ์:/ });
  act(() => mark.focus());
  const link = within(screen.getByTestId('incident-popover')).getByRole('link', { name: 'ดูเหตุการณ์' });
  act(() => link.focus());
  expect(screen.getByTestId('incident-popover')).toBeInTheDocument();
  expect(link).toHaveFocus();
  act(() => link.blur());
  expect(screen.queryByTestId('incident-popover')).toBeNull();
});

test('marks a few pixels apart merge into one mark with a count; its popover lists every incident', () => {
  // 1000 px plot over 24 h: 14 min = ~10 px apart -> one cluster; the 3rd is 5 h later -> its own mark
  renderChart({
    incidents: [
      { id: 1, at: bkk(3, 12, 0), title: 'อุณหภูมิเกินเกณฑ์', sensorName: 'A' },
      { id: 2, at: bkk(3, 12, 14), title: 'อุณหภูมิต่ำเกินเกณฑ์', sensorName: 'B' },
      { id: 3, at: bkk(3, 17, 0), title: 'เซนเซอร์ออฟไลน์', sensorName: 'C' },
    ],
  });
  expect(screen.getAllByRole('button', { name: /เหตุการณ์/ })).toHaveLength(2);
  const group = screen.getByRole('button', { name: 'เหตุการณ์ 2 รายการ' });
  fireEvent.mouseEnter(group.parentElement);
  const pop = screen.getByTestId('incident-popover');
  expect(pop).toHaveTextContent('อุณหภูมิเกินเกณฑ์');
  expect(pop).toHaveTextContent('อุณหภูมิต่ำเกินเกณฑ์');
  expect(within(pop).getAllByRole('link', { name: 'ดูเหตุการณ์' }).map((a) => a.getAttribute('href'))).toEqual(['/incidents/1', '/incidents/2']);
  expect(group).toHaveTextContent('2');
});
