// Phone layout helpers for the 2D plan: label size/overlap and zoom steps.

export const LABEL_PX = 11; // on-screen label size we want on a phone, whatever the zoom
export const LABEL_PX_DESKTOP = 12;
export const ZOOM_STEPS = [1, 1.5, 2, 3, 4];

// 0 → clamp at the ends; dir = +1 zoom in, -1 zoom out
export function nextZoom(zoom, dir) {
  const i = ZOOM_STEPS.findIndex((z) => z >= zoom);
  const cur = i === -1 ? ZOOM_STEPS.length - 1 : i;
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, cur + dir))];
}

// A phone shows the plan the width of the screen; a long flat room (24 × 6 m) is then only ~100 px tall and the pins are specks.
// The plan opens at the smallest zoom step that makes it at least MIN_PHONE_PLAN_PX tall (capped at 3×; it scrolls sideways), and
// the reset button returns to the whole plan.
export const MIN_PHONE_PLAN_PX = 160;
export function initialPhoneZoom({ roomWidth, roomDepth, basePx }) {
  if (!(roomWidth > 0) || !(roomDepth > 0) || !(basePx > 0)) return 1;
  const heightAt1 = (basePx * roomDepth) / roomWidth;
  const step = ZOOM_STEPS.find((z) => z <= 3 && heightAt1 * z >= MIN_PHONE_PLAN_PX);
  return step ?? 3;
}

// Font size in plan units (metres) that renders at `px` on screen: the plan is basePx wide at zoom 1.
export function labelFontMetres({ roomWidth, basePx, zoom, px = LABEL_PX }) {
  const pxPerMetre = (basePx * zoom) / roomWidth;
  return px / pxPerMetre;
}

// Characters that take width: Thai above/below vowels and tone marks (\p{M}) sit on a base letter, so they add none.
const baseLength = (text) => [...text.replace(/\p{M}/gu, '')].length;
const labelWidth = (text, font) => baseLength(text) * font * 0.55;

// Rough text box (metres) centred on x, sitting on baseline y.
export function labelBox({ x, y, text }, font) {
  const w = labelWidth(text, font);
  return { x0: x - w / 2, x1: x + w / 2, y0: y - font, y1: y + font * 0.3 };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export const rectsOverlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// items: [{key, x, y, text}] in priority order. Returns a Map key → item (with x clamped into [w/2, width − w/2] when
// `width` is given, so a label near the plan edge is not cut off by the viewBox) for the labels that are drawn: a label
// that would overlap one already kept (or an obstacle) falls back to its shorter `alt` text, and is hidden when that overlaps too (its pin still shows; the cards list has the value).
// `obstacles`: [{x0, x1, y0, y1, owner?}] boxes (metres) that labels must stay off — the AC boxes and sensor circles; an
// obstacle with `owner` = an item's key does not block that item (a pin's own label may touch its own pin).
// `depth` (metres, optional): a label whose box leaves [0, depth] vertically (pin on the top / bottom wall) is not usable; the
// next position is tried — full text, short text, then both again on the other side of the pin (`altY`).
export function layoutLabels(items, font, width = null, obstacles = [], depth = null) {
  const kept = [];
  const out = new Map();
  const place = (item, text) => {
    let { x } = item;
    if (width != null) {
      const half = labelWidth(text, font) / 2;
      x = half * 2 >= width ? width / 2 : Math.min(width - half, Math.max(half, x));
    }
    const placed = { ...item, x, text };
    return { placed, box: labelBox(placed, font) };
  };
  for (const item of items) {
    // the full text first, then the shorter `alt` (e.g. the value without the sensor name), then nothing
    // ... and finally the short text on the other side of the pin (`altY`), when the caller gave one
    const hasAlt = item.alt != null;
    const hasAltY = item.altY != null;
    const tries = [
      [item.text, item.y],
      ...(hasAlt ? [[item.alt, item.y]] : []),
      ...(hasAltY ? [[item.text, item.altY]] : []),
      ...(hasAlt && hasAltY ? [[item.alt, item.altY]] : []),
    ];
    for (const [text, y] of tries) {
      const { placed, box } = place({ ...item, y }, text);
      if (depth != null && (box.y0 < 0 || box.y1 > depth)) continue; // sticks out of the plan (wall)
      if (kept.some((k) => overlaps(k, box)) || obstacles.some((o) => o.owner !== item.key && overlaps(o, box))) continue;
      kept.push(box);
      out.set(item.key, placed);
      break;
    }
  }
  return out;
}

// Same as layoutLabels but only the keys (no clamping unless `width` is passed).
export function pickVisibleLabels(items, font, width = null, obstacles = [], depth = null) {
  return new Set(layoutLabels(items, font, width, obstacles, depth).keys());
}

// A pin of radius/half-size r drawn fully inside the plan: its centre is kept within [r, size − r] (a pin saved on the wall
// would otherwise be cut in half by the viewBox). Display only — the stored position is not changed.
export const clampPin = (v, r, size) => (r * 2 >= size ? size / 2 : Math.min(size - r, Math.max(r, v)));

// Pinch zoom: keep within the zoom range, 2 decimals.
export function clampZoom(zoom) {
  const lo = ZOOM_STEPS[0];
  const hi = ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return Math.round(Math.min(hi, Math.max(lo, zoom)) * 100) / 100;
}

// startZoom × (current finger distance / distance when the pinch started)
export function pinchZoom(startZoom, startDist, dist) {
  if (!(startDist > 0)) return clampZoom(startZoom);
  return clampZoom(startZoom * (dist / startDist));
}

// DOM rects ({left, top, right, bottom}) in priority order → Set of indices to hide (3D labels, in screen px).
export function hideOverlappingRects(rects) {
  const kept = [];
  const hidden = new Set();
  rects.forEach((r, i) => {
    if (kept.some((k) => rectsOverlap(k, r))) hidden.add(i);
    else kept.push(r);
  });
  return hidden;
}
