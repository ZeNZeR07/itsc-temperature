import { test, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import PinCardList from './PinCardList.jsx';

const cards = [
  { key: 'sensor-1', kind: 'sensor', id: 1, title: 'โต๊ะกลาง', subtitle: null, value: '27.1 °C', status: 'นอกเกณฑ์', tone: 'bad', draft: false },
  { key: 'ac-1', kind: 'ac', id: 1, title: 'AC-1', subtitle: 'แอร์ 1', value: '~24.2 °C', status: 'ในเกณฑ์ (ค่าประมาณ)', tone: 'ok', draft: true },
];

test('renders a labelled list with one card per item: name, value, status', () => {
  render(<PinCardList cards={cards} />);
  const list = screen.getByRole('list', { name: 'รายการเซนเซอร์และแอร์' });
  const items = within(list).getAllByTestId('pin-card');
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent('โต๊ะกลาง');
  expect(items[0]).toHaveTextContent('27.1 °C');
  expect(items[0]).toHaveTextContent('นอกเกณฑ์');
  expect(items[1]).toHaveTextContent('AC-1');
  expect(items[1]).toHaveTextContent('~24.2 °C');
  expect(items[1]).toHaveTextContent('ยังไม่บันทึก');
});

test('a card of a selectable kind is a button that selects; others are plain text', () => {
  const onSelect = vi.fn();
  render(<PinCardList cards={cards} selectableKinds={['ac']} onSelect={onSelect} selected={{ kind: 'ac', id: 1 }} />);
  expect(screen.queryByRole('button', { name: /โต๊ะกลาง/ })).not.toBeInTheDocument();
  const btn = screen.getByRole('button', { name: /AC-1/ });
  expect(btn).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(btn);
  expect(onSelect).toHaveBeenCalledWith({ kind: 'ac', id: 1 });
});

test('empty list shows a Thai note', () => {
  render(<PinCardList cards={[]} />);
  expect(screen.getByText('ยังไม่มีเซนเซอร์หรือแอร์บนผัง')).toBeInTheDocument();
});

test('a card with a reason shows it on its own full-width line below the name | value row', () => {
  const c = [{ key: 'ac-1', kind: 'ac', id: 1, title: 'AC-1', subtitle: 'แอร์ 1', value: '~ ข้อมูลไม่พอ', status: null, reason: 'ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์', tone: 'off', draft: false, kindText: null }];
  render(<PinCardList cards={c} />);
  const card = screen.getByTestId('pin-card');
  expect(card).toHaveTextContent('~ ข้อมูลไม่พอ');
  const reason = within(card).getByTestId('pin-card-reason');
  expect(reason).toHaveTextContent('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์');
  // the value column does not carry the long text, so it cannot squeeze the name
  expect(within(card).getByTestId('pin-card-value')).not.toHaveTextContent('ไม่มีเซนเซอร์');
});

test('an AC card shows its kind line; a sensor card does not', () => {
  const cards = [
    { key: 'ac-5', kind: 'ac', id: 5, title: 'AC-W', subtitle: null, value: '~24.2 °C', status: 'ในเกณฑ์ (ค่าประมาณ)', tone: 'ok', draft: false, kindText: 'ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม.' },
    { key: 'sensor-1', kind: 'sensor', id: 1, title: 'โต๊ะ', subtitle: null, value: '24.0 °C', status: 'ในเกณฑ์', tone: 'ok', draft: false, kindText: null },
  ];
  render(<PinCardList cards={cards} />);
  const [ac, sensor] = screen.getAllByTestId('pin-card');
  expect(ac).toHaveTextContent('ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม.');
  expect(sensor.textContent).not.toContain('ชนิด');
});

test('the same reason on several cards is written once above the list, not on every card; a single card keeps its own line', () => {
  const mk = (id) => ({ key: `ac-${id}`, kind: 'ac', id, title: `AC-${id}`, subtitle: null, value: '~ ข้อมูลไม่พอ', status: null, reason: 'ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์', tone: 'off', draft: false, kindText: null });
  render(<PinCardList cards={[mk(1), mk(2), mk(3)]} />);
  expect(screen.getByTestId('pin-cards-reason')).toHaveTextContent('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์');
  expect(screen.queryAllByTestId('pin-card-reason')).toHaveLength(0);
  expect(screen.getAllByTestId('pin-card-value').map((v) => v.textContent)).toEqual(['~ ข้อมูลไม่พอ', '~ ข้อมูลไม่พอ', '~ ข้อมูลไม่พอ']);
});
