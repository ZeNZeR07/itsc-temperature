// Coordinate maths shared by the 2D and 3D floor plans (spec §7: metres, x from the left, y from the top).
// 3D world: x = x_m, z = y_m, y = height above the floor (floor plane at y = 0).

const CLICK_PX = 5;
const NEAR_ROOM_M = 0.5;

// Rounds to 2 decimals without the binary float trap (1.005 -> 1.01, 3.155 -> 3.16).
export function round2(v) {
  return Number(`${Math.round(Number(`${v}e2`))}e-2`);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function clampToRoom(room, x, y) {
  return { x_m: round2(clamp(x, 0, room.width_m)), y_m: round2(clamp(y, 0, room.depth_m)) };
}

// 2D: a pointer position over the plan element (its bounding rect) -> metres.
export function pixelToMetres(room, rect, clientX, clientY) {
  const x = ((clientX - rect.left) / rect.width) * room.width_m;
  const y = ((clientY - rect.top) / rect.height) * room.depth_m;
  return clampToRoom(room, x, y);
}

// 3D: pointer position -> normalised device coordinates (-1..1, y up) for a raycaster.
export function clientToNdc(rect, clientX, clientY) {
  return {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: 1 - ((clientY - rect.top) / rect.height) * 2,
  };
}

// 3D: where a ray meets the horizontal plane y = height, or null if it never does.
export function rayPlaneHit(origin, direction, height) {
  if (Math.abs(direction.y) < 1e-9) return null;
  const t = (height - origin.y) / direction.y;
  if (t < 0) return null;
  return { x: origin.x + direction.x * t, z: origin.z + direction.z * t };
}

// 3D: where a ray meets the floor plane y = 0, or null if it never does.
export function rayFloorHit(origin, direction) {
  return rayPlaneHit(origin, direction, 0);
}

export function floorHitToMetres(room, hit) {
  return clampToRoom(room, hit.x, hit.z);
}

export function metresToWorld(x_m, y_m, height = 0) {
  return [x_m, height, y_m];
}

// True when a floor hit lies on the room floor (plus a small margin, so the walls are easy to reach).
export function isNearRoom(room, hit, margin = NEAR_ROOM_M) {
  if (!hit) return false;
  return hit.x >= -margin && hit.x <= room.width_m + margin && hit.z >= -margin && hit.z <= room.depth_m + margin;
}

// 3D: distance along the ray to the sphere (centre c, radius r), or null if missed / behind the origin.
function raySphere(origin, direction, c, r) {
  const len = Math.hypot(direction.x, direction.y, direction.z) || 1;
  const d = { x: direction.x / len, y: direction.y / len, z: direction.z / len };
  const o = { x: origin.x - c.x, y: origin.y - c.y, z: origin.z - c.z };
  const b = o.x * d.x + o.y * d.y + o.z * d.z;
  const disc = b * b - (o.x * o.x + o.y * o.y + o.z * o.z - r * r);
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t = -b - s >= 0 ? -b - s : -b + s;
  return t >= 0 ? t : null;
}

// 3D: the nearest sensor (drawn as a sphere at height `height`) that the pointer ray goes through.
export function pickSensorOnRay(ray, sensors, height, radius) {
  let best = null;
  let bestT = Infinity;
  for (const s of sensors) {
    if (s.x_m == null || s.y_m == null) continue;
    const t = raySphere(ray.origin, ray.direction, { x: s.x_m, y: height, z: s.y_m }, radius);
    if (t != null && t < bestT) {
      best = s;
      bestT = t;
    }
  }
  return best;
}

// 3D: the nearest AC (sphere around the ceiling unit) or sensor the ray goes through, as {kind, id, x_m, y_m}.
export function pickPinOnRay(ray, { acs = [], sensors = [] }, { acHeight, sensorHeight, acRadius, sensorRadius }) {
  let best = null;
  let bestT = Infinity;
  const consider = (kind, id, x_m, y_m, h, r) => {
    if (x_m == null || y_m == null) return;
    const t = raySphere(ray.origin, ray.direction, { x: x_m, y: h, z: y_m }, r);
    if (t != null && t < bestT) {
      best = { kind, id, x_m, y_m };
      bestT = t;
    }
  };
  // a wall AC hangs at its mounting height, a cassette under the ceiling
  for (const a of acs) consider('ac', a.id, a.x_m, a.y_m, a.kind === 'wall' ? (a.mount_height_m ?? 2.2) : acHeight, acRadius);
  for (const s of sensors) consider('sensor', s.sensorId, s.x_m, s.y_m, sensorHeight, sensorRadius);
  return best;
}

// A press + release that barely moved is a click; anything more is an orbit/pan drag.
export function isClick(down, up, threshold = CLICK_PX) {
  if (!down || !up) return false;
  return Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) <= threshold;
}
