import * as THREE from 'three';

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

const FOV = 45;
const FIT_MARGIN = 0.9; // the room's corners end at most 90% of the way to the picture edge: room for the labels beside the pins

// The camera moves straight back from its target (same viewing direction) until every corner of the room box is inside the
// picture of a canvas with this aspect (width / height). A long flat room (23.9 × 6.3 m) is much wider than a phone canvas.
function fitBack(position, target, room, aspect) {
  const w = room.width_m;
  const d = room.depth_m;
  const h = room.height_m ?? 3;
  const cam = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 200);
  const offset = position.map((v, i) => v - target[i]);
  const corners = [0, w].flatMap((x) => [0, h].flatMap((y) => [0, d].map((z) => new THREE.Vector3(x, y, z))));
  let k = 1;
  for (let i = 0; i < 60; i += 1) {
    cam.position.set(...target.map((v, j) => v + offset[j] * k));
    cam.lookAt(...target);
    cam.updateMatrixWorld();
    const fits = corners.every((c) => {
      const p = c.clone().project(cam);
      return Math.abs(p.x) <= FIT_MARGIN && Math.abs(p.y) <= 1;
    });
    if (fits) break;
    k *= 1.06;
  }
  return target.map((v, j) => v + offset[j] * k);
}

export function cameraFor(view, room, aspect = 1.5) {
  const w = room.width_m;
  const d = room.depth_m;
  const h = room.height_m ?? 3;
  const target = [w / 2, h / 3, d / 2];
  let position;
  if (view === 'top') position = [w / 2, Math.max(w, d) * 1.1, d / 2 + 0.01];
  else if (view === 'front') position = [w / 2, 1.6, d + Math.max(w * 0.5, 6)];
  else position = [w * 0.5, h * 3.2, d + d * 1.6];
  return { position: fitBack(position, target, room, aspect > 0 ? aspect : 1.5), target };
}
