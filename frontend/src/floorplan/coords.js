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

// 3D: where a ray meets the floor plane y = 0, or null if it never does.
export function rayFloorHit(origin, direction) {
  if (Math.abs(direction.y) < 1e-9) return null;
  const t = -origin.y / direction.y;
  if (t < 0) return null;
  return { x: origin.x + direction.x * t, z: origin.z + direction.z * t };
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

// A press + release that barely moved is a click; anything more is an orbit/pan drag.
export function isClick(down, up, threshold = CLICK_PX) {
  if (!down || !up) return false;
  return Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) <= threshold;
}
