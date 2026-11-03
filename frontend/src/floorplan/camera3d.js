// Camera presets for the 3D floor plan.
// The 2D plan draws x to the right and y_m downwards (y_m = 0 at the top edge). In 3D, x_m -> world x and
// y_m -> world z, so the camera must sit on the +z side (beyond y_m = depth) looking towards -z: then world +x
// is screen-right and y_m = 0 is the far edge, i.e. the same orientation as 2D (AC-1 on the left).
// A camera on the -z side would mirror left/right.

export const VIEWS = [
  ['oblique', 'มุมเฉียง'],
  ['top', 'มุมบน'],
  ['front', 'ด้านหน้า'],
];

export function cameraFor(view, room) {
  const w = room.width_m;
  const d = room.depth_m;
  const h = room.height_m ?? 3;
  const target = [w / 2, h / 3, d / 2];
  if (view === 'top') return { position: [w / 2, Math.max(w, d) * 1.1, d / 2 + 0.01], target };
  if (view === 'front') return { position: [w / 2, 1.6, d + Math.max(w * 0.5, 6)], target };
  return { position: [w * 0.5, h * 3.2, d + d * 1.6], target };
}
