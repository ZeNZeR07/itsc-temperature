import { describe, expect, it } from 'vitest';
import { formatDetail } from './AuditPage.jsx';

describe('audit detail text', () => {
  it('shows an empty list as "—" instead of a blank value (e.g. ลบ gateway with no open incidents)', () => {
    expect(formatDetail({ id: 5, closedIncidents: [], unlinkedSensors: 0 })).toBe('id: 5 · closedIncidents: — · unlinkedSensors: 0');
  });
  it('joins lists and stringifies objects as before', () => {
    expect(formatDetail({ closedIncidents: [3, 4], fields: { a: 1 } })).toBe('closedIncidents: 3, 4 · fields: {"a":1}');
  });
});
