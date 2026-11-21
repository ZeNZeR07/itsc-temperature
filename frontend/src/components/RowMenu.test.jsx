import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import RowMenu from './RowMenu.jsx';

afterEach(() => { vi.restoreAllMocks(); });

function rect(over) {
  return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, ...over };
}

// jsdom has no layout: fake the button rect and the popup size
function mockLayout({ button, popup, vw = 1280, vh = 800 }) {
  // `button` may be mutated by a test to simulate the page scrolling under it
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(vw);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(vh);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rectOf() {
    if (this.getAttribute('role') === 'menu') return rect({ width: popup.w, height: popup.h, right: popup.w, bottom: popup.h });
    if (this.tagName === 'BUTTON' && this.getAttribute('aria-haspopup') === 'menu') return rect(button);
    return rect({});
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function h() { return this.getAttribute('role') === 'menu' ? popup.h : 0; });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function w() { return this.getAttribute('role') === 'menu' ? popup.w : 0; });
}

const items = [{ label: 'แก้ไข', onClick: vi.fn() }, { label: 'ปิดบัญชี', danger: true, onClick: vi.fn() }];

function setup(extra) {
  return render(
    <MemoryRouter>
      <div data-testid="wrap" style={{ overflowX: 'auto' }}><RowMenu label="เมนูเพิ่มเติม A" items={extra ?? items} /></div>
    </MemoryRouter>,
  );
}

test('popup renders in a portal on document.body, not inside the table wrapper', async () => {
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(menu.parentElement.parentElement === document.body || menu.closest('[data-testid="wrap"]') === null).toBe(true);
  expect(screen.getByTestId('wrap')).not.toContainElement(menu);
  expect(menu.style.position).toBe('fixed');
});

test('positions below the button when there is room', async () => {
  mockLayout({ button: { top: 100, bottom: 130, left: 600, right: 640, width: 40, height: 30 }, popup: { w: 160, h: 80 } });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(menu.dataset.placement).toBe('bottom');
  expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(130);
  // right-aligned with the button, inside the viewport
  expect(parseFloat(menu.style.left)).toBe(640 - 160);
});

test('flips upward when there is not enough space below (last row)', async () => {
  mockLayout({ button: { top: 760, bottom: 790, left: 600, right: 640, width: 40, height: 30 }, popup: { w: 160, h: 80 } });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(menu.dataset.placement).toBe('top');
  expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(760 - 80);
  expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(0);
});

test('stays inside the viewport horizontally', async () => {
  mockLayout({ button: { top: 100, bottom: 130, left: 5, right: 45, width: 40, height: 30 }, popup: { w: 160, h: 80 }, vw: 390, vh: 844 });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  const left = parseFloat(menu.style.left);
  expect(left).toBeGreaterThanOrEqual(4);
  expect(left + 160).toBeLessThanOrEqual(390 - 4);
});

test('closes on outside click, Escape, scroll and resize', async () => {
  const button = { top: 100, bottom: 130, left: 600, right: 640, width: 40, height: 30 };
  mockLayout({ button, popup: { w: 160, h: 80 } });
  // simulate the page scrolling: the button moves up on screen, then the scroll event fires
  const scrollBy = (dy, fire) => {
    button.top += dy; button.bottom += dy;
    act(() => fire());
    button.top -= dy; button.bottom -= dy;
  };
  const user = userEvent.setup();
  setup();
  const btn = screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' });
  await user.click(btn);
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.click(document.body);
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();

  await user.click(btn);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  expect(btn).toHaveFocus();

  await user.click(btn);
  scrollBy(-40, () => window.dispatchEvent(new Event('scroll')));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();

  await user.click(btn);
  scrollBy(-40, () => document.dispatchEvent(new Event('scroll')));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();

  await user.click(btn);
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('a scroll event that did not move the button keeps the popup (late event of the scroll that revealed it)', async () => {
  mockLayout({ button: { top: 100, bottom: 130, left: 600, right: 640, width: 40, height: 30 }, popup: { w: 160, h: 80 } });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  act(() => { window.dispatchEvent(new Event('scroll')); });
  expect(screen.getByRole('menu')).toBeInTheDocument();
});

test('does not close when the popup itself is scrolled', async () => {
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  fireEvent.scroll(screen.getByRole('menu'));
  expect(screen.getByRole('menu')).toBeInTheDocument();
});

test('closes when the route changes', async () => {
  const user = userEvent.setup();
  let go;
  function Nav() { go = useNavigate(); return null; }
  render(<MemoryRouter><RowMenu label="เมนูเพิ่มเติม A" items={items} /><Nav /></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  act(() => go('/x'));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('closing with Escape/outside returns focus to the button; choosing an item runs it and closes', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  setup([{ label: 'แก้ไข', onClick }]);
  const btn = screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' });
  await user.click(btn);
  await user.click(screen.getByRole('menuitem', { name: 'แก้ไข' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  expect(btn).toHaveFocus();
});

test('keyboard: opening focuses the first item; arrows/Home/End move focus and wrap; Tab closes', async () => {
  const user = userEvent.setup();
  setup([{ label: 'หนึ่ง', onClick() {} }, { label: 'สอง', onClick() {} }, { label: 'สาม', onClick() {} }]);
  const btn = screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' });
  btn.focus();
  await user.keyboard('{Enter}');
  const [a, b, c] = screen.getAllByRole('menuitem');
  expect(a).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(b).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(c).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(a).toHaveFocus();
  await user.keyboard('{ArrowUp}');
  expect(c).toHaveFocus();
  await user.keyboard('{Home}');
  expect(a).toHaveFocus();
  await user.keyboard('{End}');
  expect(c).toHaveFocus();
  await user.keyboard('{Tab}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('ArrowDown on the closed button opens the menu; link items work and close the menu', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><RowMenu label="เมนูเพิ่มเติม A" items={[{ label: 'ดูรายละเอียด', to: '/admin/x' }]} /></MemoryRouter>);
  const btn = screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' });
  btn.focus();
  await user.keyboard('{ArrowDown}');
  expect(screen.getByRole('menuitem', { name: 'ดูรายละเอียด' })).toHaveFocus();
  await user.click(screen.getByRole('menuitem', { name: 'ดูรายละเอียด' }));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('falsy items are skipped and disabled items are not focusable targets of arrow keys', async () => {
  const user = userEvent.setup();
  setup([null, { label: 'หนึ่ง', onClick() {} }, { label: 'สอง', disabled: true, onClick() {} }, { label: 'สาม', onClick() {} }]);
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  expect(screen.getAllByRole('menuitem')).toHaveLength(3);
  const [one, , three] = screen.getAllByRole('menuitem');
  await user.keyboard('{ArrowDown}');
  expect(one).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(three).toHaveFocus();
});

test('opening with the mouse highlights no item: focus goes to the menu itself; ArrowDown/ArrowUp then pick first/last', async () => {
  const user = userEvent.setup();
  setup([{ label: 'หนึ่ง', onClick() {} }, { label: 'สอง', onClick() {} }]);
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  const [a] = screen.getAllByRole('menuitem');
  expect(menu).toHaveFocus();
  expect(a).not.toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(a).toHaveFocus();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  expect(screen.getByRole('menu')).toHaveFocus(); // the popup is re-rendered: query it again
  await user.keyboard('{ArrowUp}');
  expect(screen.getByRole('menuitem', { name: 'สอง' })).toHaveFocus();
});

test('items share one highlight colour, only on hover or keyboard focus (focus-visible), never plain :focus', async () => {
  const user = userEvent.setup();
  setup([{ label: 'หนึ่ง', onClick() {} }]);
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const cls = screen.getByRole('menuitem').className;
  expect(cls).toMatch(/hover:bg-slate-100/);
  expect(cls).toMatch(/focus-visible:bg-slate-100/);
  expect(cls).not.toMatch(/(^|\s)focus:bg-/);
});

test('g4b: a button too close to the left edge anchors the popup to the button\'s left edge (not clamped over the row\'s labels)', async () => {
  // phone card with its buttons at the left: right-aligned would start at x < 0
  mockLayout({ button: { top: 100, bottom: 130, left: 130, right: 160, width: 30, height: 30 }, popup: { w: 160, h: 80 }, vw: 390, vh: 844 });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(parseFloat(menu.style.left)).toBe(130); // opens from the button, to the right and below it
  expect(parseFloat(menu.style.top)).toBe(134);
});

test('g4b: a button at the right edge of a phone card opens the popup under it, right edges aligned, inside the viewport', async () => {
  mockLayout({ button: { top: 700, bottom: 730, left: 320, right: 350, width: 30, height: 30 }, popup: { w: 160, h: 80 }, vw: 390, vh: 844 });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(parseFloat(menu.style.left) + 160).toBe(350); // right edge = button's right edge
  expect(menu.dataset.placement).toBe('bottom');
});

test('g4b: placeMenu keeps the popup inside the viewport on every side (first / last row, phone / desktop)', async () => {
  const { placeMenu } = await import('./RowMenu.jsx');
  for (const view of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    for (const btn of [
      { top: 10, bottom: 40, left: 10, right: 40 }, { top: 10, bottom: 40, left: view.width - 40, right: view.width - 10 },
      { top: view.height - 40, bottom: view.height - 10, left: 10, right: 40 }, { top: view.height - 40, bottom: view.height - 10, left: view.width - 40, right: view.width - 10 },
    ]) {
      const p = placeMenu(btn, { width: 160, height: 110 }, view);
      expect(p.left).toBeGreaterThanOrEqual(4);
      expect(p.left + 160).toBeLessThanOrEqual(view.width - 4);
      expect(p.top).toBeGreaterThanOrEqual(4);
      expect(p.top + 110).toBeLessThanOrEqual(view.height - 4);
    }
  }
});

test('g4 the page shifts under an open popup (no scroll: rows reload, a banner appears) → the popup follows its button', async () => {
  const button = { top: 100, bottom: 130, left: 600, right: 640, width: 40, height: 30 };
  mockLayout({ button, popup: { w: 160, h: 80 } });
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม A' }));
  const menu = screen.getByRole('menu');
  expect(parseFloat(menu.style.top)).toBe(134);
  button.top += 40;
  button.bottom += 40;
  await waitFor(() => expect(parseFloat(menu.style.top)).toBe(174));
  expect(screen.getByRole('menu')).toBeInTheDocument(); // still open
});
