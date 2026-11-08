// AC kind (display only): 'cassette' = ceiling-mounted (default), 'wall' = wall-mounted.
// Plan coordinates (metres): x from the left, y from the top. facing_deg = direction the air blows INTO the room:
// 0 = +x (right), 90 = +y (down the plan), 180 = -x, 270 = -y. Mirrors backend/src/modules/devices/acKind.js.
import { round2 } from './coords.js';

export const DEFAULT_WALL_HEIGHT_M = 2.2;
export const MIN_MOUNT_HEIGHT_M = 0.3;
export const MAX_MOUNT_HEIGHT_M = 6; // same cap as the server
export const WALL_AC_SIZE_3D = [0.9, 0.3, 0.2]; // width along the wall, height, depth into the room
export const WALL_BAR_LEN = 0.9;
export const WALL_BAR_THICK = 0.22;
const ARROW_LEN = 0.5;

const KIND_LABEL = { cassette: 'ฝังเพดาน', wall: 'ติดผนัง' };
export const AC_KIND_OPTIONS = [['cassette', KIND_LABEL.cassette], ['wall', KIND_LABEL.wall]];

export const isWallAc = (ac) => ac?.kind === 'wall';
export const acKindLabel = (kind) => KIND_LABEL[kind] ?? KIND_LABEL.cassette;

/** "ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม." (height only for wall units) */
export function acKindText(ac) {
  const base = `ชนิด: ${acKindLabel(ac?.kind)}`;
  return isWallAc(ac) && ac.mount_height_m != null ? `${base} · สูงจากพื้น ${Number(ac.mount_height_m).toFixed(2)} ม.` : base;
}

/** Clamps a point onto the nearest wall of the room. Facing = perpendicular, into the room. Pure. */
export function snapToWall(room, x, y) {
  const cx = Math.min(room.width_m, Math.max(0, x));
  const cy = Math.min(room.depth_m, Math.max(0, y));
  const walls = [
    { wall: 'left', d: Math.abs(x), x_m: 0, y_m: cy, facing_deg: 0 },
    { wall: 'right', d: Math.abs(room.width_m - x), x_m: room.width_m, y_m: cy, facing_deg: 180 },
    { wall: 'top', d: Math.abs(y), x_m: cx, y_m: 0, facing_deg: 90 },
    { wall: 'bottom', d: Math.abs(room.depth_m - y), x_m: cx, y_m: room.depth_m, facing_deg: 270 },
  ];
  const best = walls.reduce((a, b) => (b.d < a.d ? b : a));
  return { x_m: round2(best.x_m), y_m: round2(best.y_m), facing_deg: best.facing_deg, wall: best.wall };
}

/** The AC fields that change when the kind select changes (applied to the draft as one edit). */
export function kindChangeFields(room, ac, kind) {
  if (kind !== 'wall') return { kind: 'cassette', facing_deg: null, mount_height_m: null };
  const { x_m, y_m, facing_deg } = snapToWall(room, ac.x_m, ac.y_m);
  return { kind: 'wall', x_m, y_m, facing_deg, mount_height_m: ac.mount_height_m ?? DEFAULT_WALL_HEIGHT_M };
}

/** null when `text` is a valid mounting height (0.3 m .. room height), otherwise a Thai message. */
export function validateMountHeight(text, room) {
  const max = Math.min(room.height_m ?? 3, MAX_MOUNT_HEIGHT_M);
  const v = Number(text);
  if (String(text).trim() === '' || !Number.isFinite(v) || v < MIN_MOUNT_HEIGHT_M || v > max) {
    return `ความสูงจากพื้นต้องเป็นตัวเลขระหว่าง ${MIN_MOUNT_HEIGHT_M} ถึง ${max} ม.`;
  }
  return null;
}

const rad = (deg) => (deg * Math.PI) / 180;

/** 2D icon of a wall AC: a long thin bar flush with the wall (inside the room) and an airflow arrow into the room. */
export function wallBar2d({ x_m, y_m, facing_deg = 0 }) {
  const dx = Math.round(Math.cos(rad(facing_deg)));
  const dy = Math.round(Math.sin(rad(facing_deg)));
  const sideWall = dx !== 0; // left / right wall: the bar is vertical
  const w = sideWall ? WALL_BAR_THICK : WALL_BAR_LEN;
  const h = sideWall ? WALL_BAR_LEN : WALL_BAR_THICK;
  // flush: the bar's outer edge lies on the wall line (x_m / y_m) and the bar extends into the room
  const rx = dx > 0 ? x_m : dx < 0 ? x_m - w : x_m - w / 2;
  const ry = dy > 0 ? y_m : dy < 0 ? y_m - h : y_m - h / 2;
  const cx = sideWall ? x_m + dx * WALL_BAR_THICK : x_m;
  const cy = sideWall ? y_m : y_m + dy * WALL_BAR_THICK;
  return {
    rect: { x: round2(rx), y: round2(ry), width: w, height: h },
    arrow: { from: { x: cx, y: cy }, to: { x: cx + dx * ARROW_LEN, y: cy + dy * ARROW_LEN }, dx, dy },
  };
}

/** 3D placement of a wall AC: flat box on the wall at mount_height_m, depth axis (local +z) along the facing. */
export function wallAcPlacement3d({ x_m, y_m, facing_deg = 0, mount_height_m = null }) {
  const size = WALL_AC_SIZE_3D;
  const dx = Math.cos(rad(facing_deg));
  const dy = Math.sin(rad(facing_deg));
  const back = size[2] / 2;
  return {
    size,
    position: [x_m + dx * back, mount_height_m ?? DEFAULT_WALL_HEIGHT_M, y_m + dy * back],
    rotationY: Math.PI / 2 - rad(facing_deg),
  };
}
