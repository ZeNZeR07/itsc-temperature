// Pure helpers for placing an uploaded 3D model in the room (kept apart from htmlToGlb.js so the page does not
// have to load three.js just to compute an offset).

/** Draft offset (metres) that puts the model's min x/z corner at the room's 0,0 (scale 1, no rotation). */
export function modelOffsetFor(bounds) {
  if (!bounds) return { offset_x: 0, offset_z: 0 };
  const r = (v) => Math.round(v * 1000) / 1000 || 0;
  return { offset_x: r(-bounds.min.x), offset_z: r(-bounds.min.z) };
}

// What the server accepts for each alignment field (backend/src/modules/devices/routes.js).
export const MODEL_LIMITS = {
  scale: { min: 0, max: 1000, exclusiveMin: true },
  rotation_y: { min: -360, max: 360 },
  offset_x: { min: -1000, max: 1000 },
  offset_z: { min: -1000, max: 1000 },
};

export function validModelValue(field, v) {
  const l = MODEL_LIMITS[field];
  return Number.isFinite(v) && (l.exclusiveMin ? v > l.min : v >= l.min) && v <= l.max;
}
