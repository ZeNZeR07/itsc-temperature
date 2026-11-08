// AC kind (display only): 'cassette' hangs from the ceiling, 'wall' sits on a wall. Pure functions.
// Plan coordinates: x from the left, y from the top (metres). facing_deg = direction the air blows INTO the room,
// 0 = +x (right), 90 = +y (down the plan), 180 = -x, 270 = -y.
export const AC_KINDS = ['cassette', 'wall'];
export const WALL_TOLERANCE_M = 0.05;
export const DEFAULT_WALL_HEIGHT_M = 2.2;
export const MIN_MOUNT_HEIGHT_M = 0.3;
export const MAX_MOUNT_HEIGHT_M = 6;

const round2 = (v) => Math.round(v * 100) / 100;

/** Every wall a point lies on (within 0.05 m; two in a corner), with the point snapped onto it. */
function wallsAt(room, x, y) {
  return [
    { wall: 'left', d: Math.abs(x), facing_deg: 0, x_m: 0, y_m: y },
    { wall: 'right', d: Math.abs(x - room.width_m), facing_deg: 180, x_m: room.width_m, y_m: y },
    { wall: 'top', d: Math.abs(y), facing_deg: 90, x_m: x, y_m: 0 },
    { wall: 'bottom', d: Math.abs(y - room.depth_m), facing_deg: 270, x_m: x, y_m: room.depth_m },
  ].filter((c) => c.d <= WALL_TOLERANCE_M + 1e-9);
}

/** The wall a point lies on (within 0.05 m), with the point snapped onto it; null when it is not on a wall. */
export function nearestWall(room, x, y) {
  const candidates = wallsAt(room, x, y);
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.d < a.d ? b : a));
  const { d, ...wall } = best;
  return wall;
}

const FACING_TOLERANCE_DEG = 0.5;
const sameAngle = (a, b) => {
  const diff = Math.abs(((a - b) % 360 + 360) % 360);
  return Math.min(diff, 360 - diff) <= FACING_TOLERANCE_DEG;
};

/**
 * Normalises the kind-related fields of an AC. Throws 'ac_wall_required' (wall AC not on a wall),
 * 'invalid_mount_height' or 'invalid_facing' (an explicit facing that does not point from the wall into the room).
 * A missing facing is derived from the wall (new wall AC / moved).
 */
export function resolveAcKind(room, { kind, x_m, y_m, facing_deg = null, mount_height_m = null }) {
  if (kind !== 'wall') return { kind: 'cassette', x_m, y_m, facing_deg: null, mount_height_m: null };
  const wall = nearestWall(room, x_m, y_m);
  if (!wall) throw new Error('ac_wall_required');
  const height = mount_height_m ?? DEFAULT_WALL_HEIGHT_M;
  if (!(height >= MIN_MOUNT_HEIGHT_M && height <= Math.min(room.height_m, MAX_MOUNT_HEIGHT_M))) throw new Error('invalid_mount_height');
  if (facing_deg != null && !wallsAt(room, x_m, y_m).some((w) => sameAngle(w.facing_deg, facing_deg))) throw new Error('invalid_facing');
  return { kind: 'wall', x_m: round2(wall.x_m), y_m: round2(wall.y_m), facing_deg: facing_deg ?? wall.facing_deg, mount_height_m: height };
}

/**
 * After a room is resized: where a wall AC goes so it stays valid. It keeps its wall (right / bottom follow the new
 * width / depth), slides along it into the smaller room and its height is clamped to the new ceiling.
 * Returns null when the AC is not a wall AC or no longer lies on a wall of the old room.
 */
export function refitWallAc(oldRoom, newRoom, ac) {
  if (ac.kind !== 'wall') return null;
  const wall = nearestWall(oldRoom, ac.x_m, ac.y_m);
  if (!wall) return null;
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  const x_m = round2(wall.wall === 'left' ? 0 : wall.wall === 'right' ? newRoom.width_m : clamp(ac.x_m, newRoom.width_m));
  const y_m = round2(wall.wall === 'top' ? 0 : wall.wall === 'bottom' ? newRoom.depth_m : clamp(ac.y_m, newRoom.depth_m));
  const maxH = Math.min(newRoom.height_m, MAX_MOUNT_HEIGHT_M);
  const mount_height_m = Math.max(MIN_MOUNT_HEIGHT_M, Math.min(ac.mount_height_m ?? DEFAULT_WALL_HEIGHT_M, maxH));
  return { x_m, y_m, facing_deg: wall.facing_deg, mount_height_m };
}
