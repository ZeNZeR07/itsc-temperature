import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RangePie from './RangePie.jsx';
import WeekCard from './WeekCard.jsx';

// g3-data: coverage only counts opening hours, so a centre closed for the whole period has no figure at all —
// that must read "closed", not "no data" / "not enough data".
describe('closed for the whole period', () => {
  it('RangePie says the centre was closed for the whole 24 h', () => {
    render(<RangePie pct={null} coveragePct={0} closed />);
    expect(screen.getByText('ศูนย์ปิดตลอด 24 ชั่วโมงล่าสุด')).toBeInTheDocument();
    expect(screen.queryByText(/ข้อมูลไม่พอ|ยังไม่มีข้อมูล/)).toBeNull();
  });

  it('RangePie without data while open says the open hours had no data', () => {
    render(<RangePie pct={null} coveragePct={0} />);
    expect(screen.getByText('ยังไม่มีข้อมูลในเวลาเปิดทำการ (24 ชั่วโมงล่าสุด)')).toBeInTheDocument();
  });

  it('WeekCard says the centre was closed for the whole 7 days', () => {
    const week = { from: 0, to: 1, inRangePct7d: null, coveragePct: 0, incomplete: true, coverageMinPct: 50, enoughData: false, closedAllPeriod: true, incidentsOpened: 0, incidentsStillOpen: 0, topAc: [] };
    render(<MemoryRouter><WeekCard week={week} roomId={1} /></MemoryRouter>);
    expect(screen.getByText('ศูนย์ปิดตลอด 7 วันล่าสุด')).toBeInTheDocument();
    expect(screen.queryByText(/ข้อมูลไม่พอ/)).toBeNull();
  });
});
