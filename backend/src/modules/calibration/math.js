const round3 = (v) => Math.round(v * 1000) / 1000;

// error = sensor_temp - reference_temp; suggestedOffset = -meanError (spec section 6).
export function computeCalibration(points) {
  const n = points.length;
  if (n === 0) return { n: 0, meanError: null, sd: null, suggestedOffset: null, spread: null };
  const errors = points.map((p) => p.sensor_temp - p.reference_temp);
  const mean = errors.reduce((a, e) => a + e, 0) / n;
  const sd = n < 2 ? null : Math.sqrt(errors.reduce((a, e) => a + (e - mean) ** 2, 0) / (n - 1));
  return {
    n,
    meanError: round3(mean) + 0,
    sd: sd === null ? null : round3(sd),
    suggestedOffset: round3(-mean) + 0, // + 0 turns -0 into 0
    spread: n < 2 ? null : round3(Math.max(...errors) - Math.min(...errors)) + 0, // biggest minus smallest error: how unsteady the points are (none with one point)
  };
}
