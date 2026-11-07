// Phone layout helpers for the 2D plan: label size/overlap and zoom steps.

export const LABEL_PX = 11; // on-screen label size we want on a phone, whatever the zoom
export const ZOOM_STEPS = [1, 1.5, 2, 3, 4];

// 0 → clamp at the ends; dir = +1 zoom in, -1 zoom out
export function nextZoom(zoom, dir) {
  const i = ZOOM_STEPS.findIndex((z) => z >= zoom);
  const cur = i === -1 ? ZOOM_STEPS.length - 1 : i;
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, cur + dir))];
}

// Font size in plan units (metres) that renders at LABEL_PX on screen: the plan is basePx wide at zoom 1.
export function labelFontMetres({ roomWidth, basePx, zoom }) {
  const pxPerMetre = (basePx * zoom) / roomWidth;
  return LABEL_PX / pxPerMetre;
}

// Rough text box (metres) centred on x, sitting on baseline y. Thai combining marks are narrow, hence 0.55.
export function labelBox({ x, y, text }, font) {
  const w = [...text].length * font * 0.55;
  return { x0: x - w / 2, x1: x + w / 2, y0: y - font, y1: y + font * 0.3 };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// items: [{key, x, y, text}] in priority order. Returns the Set of keys whose label is drawn: a label that would
// overlap one already kept is hidden (its pin still shows; the cards list has the value).
export function pickVisibleLabels(items, font) {
  const kept = [];
  const keys = new Set();
  for (const item of items) {
    const box = labelBox(item, font);
    if (kept.some((k) => overlaps(k, box))) continue;
    kept.push(box);
    keys.add(item.key);
  }
  return keys;
}
