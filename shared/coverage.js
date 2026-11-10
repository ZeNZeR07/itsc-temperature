// How much of a period actually has data decides how a "% in range" figure is shown: 100% in range of 4% of the period says
// nothing. Below the threshold (setting `coverage_min_pct`, default 50) the main text is "ข้อมูลไม่พอ (ครบ 4%)" and the
// in-range share only appears small beside it. Shared by the dashboard, the 7-day card and the PDF report.

export const DEFAULT_COVERAGE_MIN_PCT = 50;

export const coverageMinPctOf = (v) => (Number.isFinite(v) && v >= 0 && v <= 100 ? v : DEFAULT_COVERAGE_MIN_PCT);

// true when there is enough data to trust the in-range share (a missing coverage counts as not enough)
export function enoughCoverage(coveragePct, minPct = DEFAULT_COVERAGE_MIN_PCT) {
  return Number.isFinite(coveragePct) && coveragePct >= coverageMinPctOf(minPct);
}

// '4%' / '<1%' (some data, but rounding it to 0% would read as "no data") / '0%' (none or unknown)
export const coveragePctText = (v) => {
  const x = Number.isFinite(v) ? v : 0;
  return x > 0 && x < 1 ? '<1%' : `${Math.round(x)}%`;
};

export const coverageText = (coveragePct) => `ความครบถ้วนของข้อมูล ${coveragePctText(coveragePct)}`;
export const notEnoughDataText = (coveragePct) => `ข้อมูลไม่พอ (ครบ ${coveragePctText(coveragePct)})`;
