import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TargetLink from './TargetLink.jsx';

let role = 'admin';
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, role } }) }));

const incident = { target_kind: 'gateway', target_id: 4, target: { name: 'ห้องแล็บ 1' } };
const renderLink = () => render(<MemoryRouter><TargetLink incident={incident} /></MemoryRouter>);

test('a gateway incident leads an admin to that gateway\'s page and staff to the gateway list', () => {
  role = 'admin';
  const a = renderLink();
  expect(screen.getByRole('link')).toHaveAttribute('href', '/admin/gateways/4');
  a.unmount();
  role = 'staff';
  renderLink();
  expect(screen.getByRole('link')).toHaveAttribute('href', '/admin/gateways');
});
