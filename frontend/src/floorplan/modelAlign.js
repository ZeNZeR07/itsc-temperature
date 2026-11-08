// Pure helpers for placing an uploaded 3D model in the room (kept apart from htmlToGlb.js so the page does not
// have to load three.js just to compute an offset).

const round = (v) => Math.round(v * 1000) / 1000 || 0; // mm, never -0

/**
 * Draft offsets (metres) that put the model's min x/z corner at the room's 0,0 and its lowest point on the floor,
 * for the given scale and rotation. Plan3D draws the model as  world = R_y(rotation) * (scale * p) + offset, so the
 * four footprint corners are scaled and rotated the same way before the minimum is taken.
 */
export function modelOffsetFor(bounds, { scale = 1, rotation_y = 0 } = {}) {
  if (!bounds?.min) return { offset_x: 0, offset_y: 0, offset_z: 0 };
  const { min } = bounds;
  const max = bounds.max ?? min;
  const t = (rotation_y * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  let minX = Infinity;
  let minZ = Infinity;
  for (const x of [min.x, max.x]) {
    for (const z of [min.z, max.z]) {
      const sx = x * scale;
      const sz = z * scale;
      minX = Math.min(minX, sx * cos + sz * sin);
      minZ = Math.min(minZ, -sx * sin + sz * cos);
    }
  }
  return { offset_x: round(-minX), offset_y: round(-(min.y ?? 0) * scale), offset_z: round(-minZ) };
}

// What the server accepts for each alignment field (backend/src/modules/devices/routes.js).
export const MODEL_LIMITS = {
  scale: { min: 0, max: 1000, exclusiveMin: true },
  rotation_y: { min: -360, max: 360 },
  offset_x: { min: -1000, max: 1000 },
  offset_y: { min: -1000, max: 1000 },
  offset_z: { min: -1000, max: 1000 },
};

export function validModelValue(field, v) {
  const l = MODEL_LIMITS[field];
  return Number.isFinite(v) && (l.exclusiveMin ? v > l.min : v >= l.min) && v <= l.max;
}
