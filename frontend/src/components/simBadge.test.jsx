import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { isSimulatedMac, isSimulated } from '../lib/mac.js';
import SimBadge from './SimBadge.jsx';
import SensorNameLink from './SensorNameLink.jsx';
import TargetLink from './TargetLink.jsx';
import SensorCard from '../dashboard/SensorCard.jsx';
import PinCardList from '../floorplan/PinCardList.jsx';
import PinPanel from '../floorplan/PinPanel.jsx';
import { buildPinCards } from '../floorplan/pinCards.js';

vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, role: 'admin' } }) }));

const SIM = 'จำลอง';
const inRouter = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

test('isSimulatedMac: only the 02:51:4d prefix, any notation', () => {
  expect(isSimulatedMac('02514d000001')).toBe(true);
  expect(isSimulatedMac('02:51:4D:00:00:09')).toBe(true);
  expect(isSimulatedMac('a4c1384167e1')).toBe(false);
  expect(isSimulatedMac(null)).toBe(false);
});

test('isSimulated reads the simulated flag (viewer APIs) or the MAC (admin APIs)', () => {
  expect(isSimulated({ simulated: true })).toBe(true);
  expect(isSimulated({ mac: '02514d000001' })).toBe(true);
  expect(isSimulated({ mac: 'a4c1384167e1' })).toBe(false);
  expect(isSimulated({ simulated: false, mac: 'a4c1384167e1' })).toBe(false);
  expect(isSimulated(null)).toBe(false);
});

test('SimBadge: a small "จำลอง" label for a simulated sensor, nothing for a real one', () => {
  const a = render(<SimBadge sensor={{ mac: '02514d000001' }} />);
  expect(screen.getByText(SIM)).toHaveAttribute('data-testid', 'sim-badge');
  a.unmount();
  const b = render(<SimBadge sensor={{ mac: 'a4c1384167e1' }} />);
  expect(b.container).toBeEmptyDOMElement();
});

test('sensor name link (admin sensors table/cards, centre page) shows the badge only for the simulated one', () => {
  inRouter(<><SensorNameLink sensor={{ id: 1, mac: '02514d000001', name: 'เซนเซอร์ 1', room_id: 1 }} /><SensorNameLink sensor={{ id: 2, mac: 'a4c1384167e1', name: 'เซนเซอร์ 2', room_id: 1 }} /></>);
  expect(screen.getAllByText(SIM)).toHaveLength(1);
  expect(screen.getByText('เซนเซอร์ 1').closest('div')).toHaveTextContent(SIM);
  expect(screen.getByText('เซนเซอร์ 2').closest('div')).not.toHaveTextContent(SIM);
});

test('dashboard card', () => {
  render(<><SensorCard sensor={{ sensorId: 1, name: 'ตัวจำลอง', simulated: true, online: true, temp: 24, ts: Date.now() }} /><SensorCard sensor={{ sensorId: 2, name: 'ตัวจริง', simulated: false, online: true, temp: 24, ts: Date.now() }} /></>);
  const [a, b] = screen.getAllByTestId('sensor-card');
  expect(a).toHaveTextContent(SIM);
  expect(b).not.toHaveTextContent(SIM);
});

test('incident target link (list + detail)', () => {
  const inc = (simulated) => ({ target_kind: 'sensor', target_id: 3, target: { name: 'โต๊ะ', roomId: 1, simulated } });
  const a = inRouter(<TargetLink incident={inc(true)} />);
  expect(screen.getByText(SIM)).toBeInTheDocument();
  a.unmount();
  inRouter(<TargetLink incident={inc(false)} />);
  expect(screen.queryByText(SIM)).not.toBeInTheDocument();
});

test('an AC incident never gets the badge', () => {
  inRouter(<TargetLink incident={{ target_kind: 'ac', target_id: 3, target: { name: 'AC-1', roomId: 1 } }} />);
  expect(screen.queryByText(SIM)).not.toBeInTheDocument();
});

test('floor plan: phone card list and the pin panel', () => {
  const cards = buildPinCards({ sensors: [
    { sensorId: 1, name: 'จำลอง 1', simulated: true, x_m: 3, y_m: 3, online: true, temp: 24, inRange: true },
    { sensorId: 2, name: 'จริง 2', simulated: false, x_m: 6, y_m: 3, online: true, temp: 24, inRange: true },
  ], tMin: 18, tMax: 26 });
  render(<PinCardList cards={cards} />);
  const [a, b] = screen.getAllByTestId('pin-card');
  expect(a).toHaveTextContent(SIM);
  expect(b).not.toHaveTextContent(SIM);
});

test('floor plan pin panel of a simulated sensor', () => {
  const noop = vi.fn();
  inRouter(<PinPanel kind="sensor" item={{ sensorId: 1, name: 'จำลอง 1', simulated: true, x_m: 3, y_m: 3 }} room={{ id: 1, width_m: 20, depth_m: 6 }} onUpdate={noop} onDisable={noop} onRemove={noop} onClose={noop} />);
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(SIM);
});
