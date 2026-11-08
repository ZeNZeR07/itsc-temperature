// Turns a three.js demo page (.html with a top-level `scene`) into a .glb, entirely in the admin's browser.
// The page is run in a hidden sandboxed iframe (scripts only: no same-origin, no navigation/popups/forms), an
// injected script posts scene.toJSON() back, and the parent rebuilds it with ObjectLoader and exports it with
// GLTFExporter. The server only ever receives the resulting .glb, never the html.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const IFRAME_SANDBOX = 'allow-scripts';
export const CONVERT_TIMEOUT_MS = 20_000;
export const SETTLE_MS = 1500; // after window load, give the page time to build its scene
export const CONVERT_ERROR_TEXT = 'แปลงไฟล์ไม่สำเร็จ: ไม่พบฉาก 3D (ต้องเป็นไฟล์ three.js ที่มีตัวแปร scene) หรือเครื่องไม่ได้ต่ออินเทอร์เน็ต';

export const EXTERNAL_TEXTURE_TEXT = 'ไฟล์ใช้รูปจากภายนอก — ใส่รูปไว้ในไฟล์หรือใช้ .glb';

/** True when the scene JSON refers to an image that is not embedded (a http(s) or relative url): exporting it can fail on a tainted canvas. */
export function hasExternalImages(json) {
  return (json?.images ?? []).some((i) => {
    const url = Array.isArray(i?.url) ? i.url[0] : i?.url;
    return typeof url === 'string' && !url.startsWith('data:');
  });
}

export function convertError(reason, thai = CONVERT_ERROR_TEXT) {
  return Object.assign(new Error(`convert_${reason}`), { reason, thai });
}

// Runs inside the iframe, after the page's own scripts. A classic script's top-level const/let is visible to later
// classic scripts by its bare name, so `scene` is found even though it is not on window.
function injected(settleMs) {
  const send = (msg) => parent.postMessage(msg, '*');
  const run = () => {
    try {
      let s;
      try {
        // eslint-disable-next-line no-undef
        s = typeof scene !== 'undefined' ? scene : window.scene;
      } catch {
        s = window.scene;
      }
      if (!s || s.isScene !== true) return send({ type: 'itsc-3d-error', reason: 'no_scene' });
      const drop = [];
      s.traverse((o) => {
        const helper = /Helper$/.test(o.type) || /Helper$/.test(o.constructor?.name ?? '');
        if (o.isLight || o.isCamera || o.isSprite || helper) drop.push(o);
      });
      drop.forEach((o) => o.parent && o.parent.remove(o));
      // EdgesGeometry / WireframeGeometry are serialised without their data: turn them into plain geometry first
      const T = window.THREE;
      if (T && T.BufferGeometry) {
        s.traverse((o) => {
          const g = o.geometry;
          if (g && (g.type === 'EdgesGeometry' || g.type === 'WireframeGeometry') && g.attributes && g.attributes.position) {
            const plain = new T.BufferGeometry();
            plain.setAttribute('position', g.attributes.position.clone());
            if (g.index) plain.setIndex(g.index.clone());
            o.geometry = plain;
          }
        });
      }
      s.updateMatrixWorld(true); // toJSON reads each object's matrix; a page that never rendered has identity ones
      return send({ type: 'itsc-3d-scene', json: s.toJSON() });
    } catch (err) {
      return send({ type: 'itsc-3d-error', reason: 'no_scene', detail: String(err) });
    }
  };
  const go = () => setTimeout(run, settleMs);
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go);
}

const CLOSE_SCRIPT = '</scr' + 'ipt>';

/** The page text with the injected script appended at the end of <body>. */
export function buildSrcdoc(html, settleMs = SETTLE_MS) {
  const script = `<script>(${injected.toString()})(${Number(settleMs)});${CLOSE_SCRIPT}`;
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at === -1 ? html + script : html.slice(0, at) + script + html.slice(at);
}

/** Runs the page and resolves with scene.toJSON(). Rejects with convertError('no_scene' | 'timeout'). */
export function renderSceneJson(html, { timeoutMs = CONVERT_TIMEOUT_MS, settleMs = SETTLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', IFRAME_SANDBOX);
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.title = 'แปลงโมเดล 3D';
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden;pointer-events:none';
    let timer;
    const finish = (fn, value) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove();
      fn(value);
    };
    function onMessage(event) {
      if (!frame.contentWindow || event.source !== frame.contentWindow) return;
      const d = event.data;
      if (d?.type === 'itsc-3d-scene' && d.json) finish(resolve, d.json);
      else if (d?.type === 'itsc-3d-error') finish(reject, convertError('no_scene'));
    }
    window.addEventListener('message', onMessage);
    timer = setTimeout(() => finish(reject, convertError('timeout')), timeoutMs);
    frame.srcdoc = buildSrcdoc(html, settleMs);
    document.body.append(frame);
  });
}

// Geometry types whose JSON carries no data in older three.js versions (r128 writes only { uuid, type }).
const DATALESS = new Set(['EdgesGeometry', 'WireframeGeometry']);

/** The scene JSON without geometries ObjectLoader cannot rebuild, and without the objects that use them. */
export function withoutUnloadable(json) {
  const bad = new Set((json.geometries ?? []).filter((g) => DATALESS.has(g.type) && !g.data && !g.attributes).map((g) => g.uuid));
  if (!bad.size) return json;
  const clean = (o) => ({ ...o, children: o.children?.filter((c) => !bad.has(c.geometry)).map(clean) });
  const out = { ...json, geometries: json.geometries.filter((g) => !bad.has(g.uuid)), object: clean(json.object) };
  if (!out.object.children) delete out.object.children;
  return out;
}

/** three.js scene JSON -> binary glTF (ArrayBuffer). */
export async function sceneJsonToGlb(json) {
  let scene;
  try {
    scene = await new THREE.ObjectLoader().parseAsync(withoutUnloadable(json));
    if (!scene.isObject3D || !scene.children.length) throw new Error('empty');
  } catch {
    throw convertError('bad_scene');
  }
  try {
    return await new Promise((resolve, reject) => {
      new GLTFExporter().parse(scene, (result) => resolve(result), reject, { binary: true });
    });
  } catch (err) {
    if (hasExternalImages(json) || err?.name === 'SecurityError') throw convertError('external_textures', EXTERNAL_TEXTURE_TEXT);
    throw convertError('export_failed', 'แปลงไฟล์ไม่สำเร็จ: ส่งออกเป็น .glb ไม่ได้');
  }
}

/** Bounding box { min, max } (plain numbers) of a .glb. Null when it cannot be read or is empty. */
export async function glbBounds(buffer) {
  try {
    const { scene } = await new GLTFLoader().parseAsync(buffer, '');
    scene.updateMatrixWorld(true); // a freshly parsed scene has identity world matrices until this
    const box = new THREE.Box3().setFromObject(scene);
    if (box.isEmpty()) return null;
    return { min: { x: box.min.x, y: box.min.y, z: box.min.z }, max: { x: box.max.x, y: box.max.y, z: box.max.z } };
  } catch {
    return null;
  }
}

export { modelOffsetFor } from './modelAlign.js';

/** Whole pipeline for a .html file's text: resolves { glb, bounds }. */
export async function convertHtmlToGlb(html, opts) {
  const json = await renderSceneJson(html, opts);
  const glb = await sceneJsonToGlb(json);
  return { glb, bounds: await glbBounds(glb) };
}
