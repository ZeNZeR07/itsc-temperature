import { test, expect, describe, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  CONVERT_ERROR_TEXT, EXTERNAL_TEXTURE_TEXT, IFRAME_SANDBOX, buildSrcdoc, glbBounds, hasExternalImages, modelOffsetFor, renderSceneJson, sceneJsonToGlb, withoutUnloadable,
} from './htmlToGlb.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const iframeEl = () => document.querySelector('iframe');
const post = (source, data) => window.dispatchEvent(new MessageEvent('message', { data, source }));

describe('buildSrcdoc', () => {
  test('appends the injected script at the end of <body>, after the page scripts', () => {
    const out = buildSrcdoc('<html><body><p>x</p><script>const scene = 1;</script></body></html>');
    const i = out.indexOf('itsc-3d-scene');
    expect(i).toBeGreaterThan(out.indexOf('const scene = 1;'));
    expect(out.indexOf('</body>')).toBeGreaterThan(i);
    expect(out.match(/<\/body>/g)).toHaveLength(1);
  });
  test('works for a fragment with no <body>', () => {
    const out = buildSrcdoc('<p>hi</p>');
    expect(out.startsWith('<p>hi</p>')).toBe(true);
    expect(out).toContain('itsc-3d-scene');
  });
});

describe('renderSceneJson', () => {
  test('puts the page in a hidden iframe with sandbox="allow-scripts" only, and removes it afterwards', async () => {
    const p = renderSceneJson('<html><body></body></html>', { timeoutMs: 1000 });
    const f = iframeEl();
    expect(f).not.toBeNull();
    expect(f.getAttribute('sandbox')).toBe('allow-scripts');
    expect(IFRAME_SANDBOX).toBe('allow-scripts');
    for (const bad of ['allow-same-origin', 'allow-top-navigation', 'allow-popups', 'allow-forms']) {
      expect(f.getAttribute('sandbox')).not.toContain(bad);
    }
    expect(f.getAttribute('aria-hidden')).toBe('true');
    expect(f.getAttribute('srcdoc')).toContain('itsc-3d-scene');
    post(f.contentWindow, { type: 'itsc-3d-scene', json: { object: { type: 'Scene' } } });
    await expect(p).resolves.toEqual({ object: { type: 'Scene' } });
    expect(iframeEl()).toBeNull();
  });

  test('rejects with the Thai message when the page reports no scene', async () => {
    const p = renderSceneJson('<p/>', { timeoutMs: 1000 });
    post(iframeEl().contentWindow, { type: 'itsc-3d-error', reason: 'no_scene' });
    await expect(p).rejects.toMatchObject({ reason: 'no_scene', thai: CONVERT_ERROR_TEXT });
    expect(CONVERT_ERROR_TEXT).toBe('แปลงไฟล์ไม่สำเร็จ: ไม่พบฉาก 3D (ต้องเป็นไฟล์ three.js ที่มีตัวแปร scene) หรือเครื่องไม่ได้ต่ออินเทอร์เน็ต');
    expect(iframeEl()).toBeNull();
  });

  test('times out after 20 s by default', async () => {
    vi.useFakeTimers();
    const p = renderSceneJson('<p/>');
    const assertion = expect(p).rejects.toMatchObject({ reason: 'timeout', thai: CONVERT_ERROR_TEXT });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(iframeEl()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    await assertion;
    expect(iframeEl()).toBeNull();
  });

  test('ignores messages that do not come from its own iframe', async () => {
    vi.useFakeTimers();
    const p = renderSceneJson('<p/>', { timeoutMs: 500 });
    const assertion = expect(p).rejects.toMatchObject({ reason: 'timeout' });
    post(window, { type: 'itsc-3d-scene', json: { evil: true } });
    post(null, { type: 'itsc-3d-scene', json: { evil: true } });
    const other = document.createElement('iframe');
    document.body.append(other);
    post(other.contentWindow, { type: 'itsc-3d-scene', json: { evil: true } });
    await vi.advanceTimersByTimeAsync(600);
    await assertion; // the forged scene never resolved it
  });

  test('ignores unrelated messages from its own iframe', async () => {
    vi.useFakeTimers();
    const p = renderSceneJson('<p/>', { timeoutMs: 500 });
    const assertion = expect(p).rejects.toMatchObject({ reason: 'timeout' });
    post(iframeEl().contentWindow, { type: 'something-else' });
    post(iframeEl().contentWindow, 'hello');
    await vi.advanceTimersByTimeAsync(600);
    await assertion;
  });
});

describe('sceneJsonToGlb', () => {
  test('rebuilds a three.js scene JSON and exports a binary glTF (the sample uses three@0.128 JSON)', async () => {
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
    mesh.position.set(-3, 0.5, -1);
    scene.add(mesh);
    scene.updateMatrixWorld(true); // what the injected script does before toJSON()
    const glb = await sceneJsonToGlb(scene.toJSON());
    expect(glb.byteLength).toBeGreaterThan(100);
    expect(new TextDecoder().decode(new Uint8Array(glb, 0, 4))).toBe('glTF');
  });

  test('the exported glb loads again and keeps its size/position (bounds)', async () => {
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshStandardMaterial());
    mesh.position.set(-3, 0.5, -1);
    scene.add(mesh);
    scene.updateMatrixWorld(true); // what the injected script does before toJSON()
    const glb = await sceneJsonToGlb(scene.toJSON());
    const b = await glbBounds(glb);
    expect(b.min.x).toBeCloseTo(-4);
    expect(b.max.x).toBeCloseTo(-2);
    expect(b.min.z).toBeCloseTo(-3);
    expect(b.max.z).toBeCloseTo(1);
    const loaded = await new GLTFLoader().parseAsync(glb, '');
    expect(loaded.scene).toBeTruthy();
  });

  test('rejects with a Thai message for json that is not a scene', async () => {
    await expect(sceneJsonToGlb({ nonsense: true })).rejects.toMatchObject({ thai: expect.stringContaining('แปลงไฟล์ไม่สำเร็จ') });
  });
});

describe('external textures', () => {
  // jsdom never loads images, so the loader is replaced by one that returns a small scene (the export step is what is under test)
  const withExternal = (url) => {
    const sc = new THREE.Scene();
    sc.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff })));
    vi.spyOn(THREE.ObjectLoader.prototype, 'parseAsync').mockResolvedValue(sc);
    return { images: [{ uuid: 'i1', url }] };
  };
  test('hasExternalImages: http(s)/relative urls count, embedded data: urls do not', () => {
    expect(hasExternalImages({ images: [{ url: 'https://x.test/a.jpg' }] })).toBe(true);
    expect(hasExternalImages({ images: [{ url: 'textures/a.jpg' }] })).toBe(true);
    expect(hasExternalImages({ images: [{ url: 'data:image/png;base64,AAAA' }] })).toBe(false);
    expect(hasExternalImages({})).toBe(false);
  });
  test('an export failure with an outside image says so clearly', async () => {
    vi.spyOn(GLTFExporter.prototype, 'parse').mockImplementation((_s, _ok, fail) => fail(new Error('tainted')));
    await expect(sceneJsonToGlb(withExternal('https://x.test/a.jpg'))).rejects.toMatchObject({
      reason: 'external_textures',
      thai: EXTERNAL_TEXTURE_TEXT,
    });
    expect(EXTERNAL_TEXTURE_TEXT).toBe('ไฟล์ใช้รูปจากภายนอก — ใส่รูปไว้ในไฟล์หรือใช้ .glb');
  });
  test('an export failure without outside images keeps the generic message', async () => {
    vi.spyOn(GLTFExporter.prototype, 'parse').mockImplementation((_s, _ok, fail) => fail(new Error('boom')));
    await expect(sceneJsonToGlb(withExternal('data:image/png;base64,AAAA'))).rejects.toMatchObject({ reason: 'export_failed' });
  });
});

describe('scene JSON from other three.js versions', () => {
  // three r128 writes EdgesGeometry as just { uuid, type } (no parameters, no data): r187's ObjectLoader cannot rebuild it
  const json = () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const scene = new THREE.Scene();
    scene.add(box);
    scene.updateMatrixWorld(true);
    const j = scene.toJSON();
    j.geometries.push({ uuid: 'EDGES-1', type: 'EdgesGeometry' });
    j.materials.push({ uuid: 'LINE-1', type: 'LineBasicMaterial', color: 0xffffff });
    j.object.children.push({ uuid: 'LINES-1', type: 'LineSegments', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], geometry: 'EDGES-1', material: 'LINE-1' });
    return j;
  };

  test('withoutUnloadable drops geometries that carry no data, and the objects that use them', () => {
    const out = withoutUnloadable(json());
    expect(out.geometries.map((g) => g.type)).toEqual(['BoxGeometry']);
    expect(out.object.children.map((c) => c.type)).toEqual(['Mesh']);
  });

  test('withoutUnloadable leaves a good scene alone', () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
    const j = scene.toJSON();
    expect(withoutUnloadable(j)).toEqual(j);
  });

  test('sceneJsonToGlb still exports the rest of the scene instead of failing', async () => {
    const glb = await sceneJsonToGlb(json());
    expect(new TextDecoder().decode(new Uint8Array(glb, 0, 4))).toBe('glTF');
  });
});

describe('modelOffsetFor', () => {
  test('moves the min corner to x 0, z 0 (rounded to cm)', () => {
    expect(modelOffsetFor({ min: { x: -11.94, z: -3.155 } })).toEqual({ offset_x: 11.94, offset_y: 0, offset_z: 3.155 });
    expect(modelOffsetFor({ min: { x: 2.5, z: 0 } })).toEqual({ offset_x: -2.5, offset_y: 0, offset_z: 0 });
    expect(modelOffsetFor(null)).toEqual({ offset_x: 0, offset_y: 0, offset_z: 0 });
  });
});
