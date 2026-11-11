import { test, expect, describe } from 'vitest';
import {
  applyDraft, canRedo, canUndo, draftReducer, initialDraft, listChanges, nextAcDefaults, summarize,
} from './floorDraft.js';

const ROOM_ID = 1;
const AC1 = { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1 };
const AC2 = { id: 2, code: 'AC-2', name: 'แอร์ 2', x_m: 8.955, y_m: 3.155, active: 1 };
// live readings (one entry per sensor of the room) and the admin sensor list
const LIVE = [{ sensorId: 1, name: 'โต๊ะกลาง', x_m: 6, y_m: 3, temp: 24, online: true, inRange: true }];
const S1 = { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3 };
const S9 = { id: 9, name: 'ตัวใหม่', room_id: null, state: 'unassigned', x_m: null, y_m: null };

const run = (...actions) => actions.reduce(draftReducer, initialDraft());
const changesOf = (d) => listChanges(d.present, ROOM_ID);
const view = (d, acUnits = [AC1, AC2], sensors = LIVE) => applyDraft(d.present, { acUnits, sensors, sensorInfo: [S1, S9] });

describe('actions', () => {
  test('a fresh draft has no changes and nothing to undo', () => {
    const d = initialDraft();
    expect(changesOf(d)).toEqual([]);
    expect(canUndo(d)).toBe(false);
    expect(canRedo(d)).toBe(false);
  });

  test('placeAc adds a draft AC with a temporary id and a POST', () => {
    const d = run({ type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 });
    const v = view(d);
    expect(v.acs).toHaveLength(3);
    expect(v.acs[2]).toMatchObject({ id: 'new-1', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2, draft: true });
    expect(changesOf(d)).toEqual([
      expect.objectContaining({ op: 'create', method: 'POST', url: '/api/rooms/1/ac-units', body: { code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 } }),
    ]);
  });

  test('placeSensor puts an unassigned sensor on the plan and PATCHes room, position and state', () => {
    const d = run({ type: 'placeSensor', sensor: S9, roomId: ROOM_ID, x_m: 11.94, y_m: 1.61 });
    const s = view(d).sensors.find((x) => x.sensorId === 9);
    expect(s).toMatchObject({ name: 'ตัวใหม่', x_m: 11.94, y_m: 1.61, draft: true });
    expect(changesOf(d)).toEqual([
      expect.objectContaining({ op: 'place', method: 'PATCH', url: '/api/sensors/9', body: { roomId: 1, x_m: 11.94, y_m: 1.61, state: 'active' } }),
    ]);
  });

  test('move an existing AC and a sensor -> PATCH with only x/y', () => {
    const d = run(
      { type: 'move', kind: 'ac', id: 1, x_m: 4, y_m: 2, current: AC1 },
      { type: 'move', kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25, current: S1 },
    );
    expect(changesOf(d).map(({ op, method, url, body }) => ({ op, method, url, body }))).toEqual([
      { op: 'move', method: 'PATCH', url: '/api/ac-units/1', body: { x_m: 4, y_m: 2 } },
      { op: 'move', method: 'PATCH', url: '/api/sensors/1', body: { x_m: 9.5, y_m: 2.25 } },
    ]);
    const v = view(d);
    expect(v.acs[0]).toMatchObject({ x_m: 4, y_m: 2, draft: true });
    expect(v.acs[1].draft).toBe(false);
    // live fields (temperature) are kept, the position comes from the draft
    expect(v.sensors[0]).toMatchObject({ x_m: 9.5, y_m: 2.25, temp: 24, draft: true });
  });

  test('moving a new AC changes its POST, not a second request', () => {
    const d = run(
      { type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 },
      { type: 'move', kind: 'ac', id: 'new-1', x_m: 13, y_m: 3 },
    );
    expect(changesOf(d)).toHaveLength(1);
    expect(changesOf(d)[0].body).toEqual({ code: 'AC-3', name: 'แอร์ 3', x_m: 13, y_m: 3 });
  });

  test('moving back to the saved spot leaves no change', () => {
    const d = run(
      { type: 'move', kind: 'sensor', id: 1, x_m: 9, y_m: 2, current: S1 },
      { type: 'move', kind: 'sensor', id: 1, x_m: 6, y_m: 3, current: S1 },
    );
    expect(changesOf(d)).toEqual([]);
  });

  test('updateFields edits code/name and position of an AC', () => {
    const d = run({ type: 'updateFields', kind: 'ac', id: 1, fields: { code: 'AC-1A', name: 'แอร์หน้าต่าง' }, current: AC1 });
    expect(changesOf(d)[0]).toMatchObject({ op: 'edit', method: 'PATCH', url: '/api/ac-units/1', body: { code: 'AC-1A', name: 'แอร์หน้าต่าง' } });
    expect(view(d).acs[0]).toMatchObject({ code: 'AC-1A', name: 'แอร์หน้าต่าง' });
  });

  test('disableAc hides an existing AC and DELETEs it; a new AC is just dropped', () => {
    const d = run(
      { type: 'disableAc', id: 2, current: AC2 },
      { type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 },
      { type: 'disableAc', id: 'new-1' },
    );
    expect(view(d).acs.map((a) => a.id)).toEqual([1]);
    expect(changesOf(d)).toEqual([expect.objectContaining({ op: 'disable', method: 'DELETE', url: '/api/ac-units/2' })]);
  });

  test('removeSensorFromPlan clears the coordinates', () => {
    const d = run({ type: 'removeSensorFromPlan', id: 1, current: S1 });
    expect(changesOf(d)[0]).toMatchObject({ op: 'unplace', method: 'PATCH', url: '/api/sensors/1', body: { x_m: null, y_m: null } });
    expect(view(d).sensors[0]).toMatchObject({ x_m: null, y_m: null });
  });

  test('placing an unassigned sensor and then removing it again is no change', () => {
    const d = run(
      { type: 'placeSensor', sensor: S9, roomId: ROOM_ID, x_m: 2, y_m: 2 },
      { type: 'removeSensorFromPlan', id: 9 },
    );
    expect(changesOf(d)).toEqual([]);
  });
});

describe('undo / redo / reset', () => {
  const place = { type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 };
  const move = { type: 'move', kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25, current: S1 };

  test('undo takes back one action at a time, redo re-applies it', () => {
    let d = run(place, move);
    expect(changesOf(d)).toHaveLength(2);
    d = draftReducer(d, { type: 'undo' });
    expect(changesOf(d).map((c) => c.op)).toEqual(['create']);
    expect(view(d).sensors[0]).toMatchObject({ x_m: 6, y_m: 3 });
    expect(canRedo(d)).toBe(true);
    d = draftReducer(d, { type: 'undo' });
    expect(changesOf(d)).toEqual([]);
    expect(canUndo(d)).toBe(false);
    d = draftReducer(d, { type: 'redo' });
    d = draftReducer(d, { type: 'redo' });
    expect(changesOf(d)).toHaveLength(2);
    expect(canRedo(d)).toBe(false);
  });

  test('a new action after undo drops the redo history', () => {
    let d = run(place, move, { type: 'undo' });
    d = draftReducer(d, { type: 'move', kind: 'ac', id: 1, x_m: 4, y_m: 2, current: AC1 });
    expect(canRedo(d)).toBe(false);
  });

  test('undo / redo with nothing to do keep the same state', () => {
    const d = initialDraft();
    expect(draftReducer(d, { type: 'undo' })).toBe(d);
    expect(draftReducer(d, { type: 'redo' })).toBe(d);
  });

  test('reset throws away every change and the history', () => {
    const d = draftReducer(run(place, move), { type: 'reset' });
    expect(changesOf(d)).toEqual([]);
    expect(canUndo(d)).toBe(false);
    expect(canRedo(d)).toBe(false);
  });

  test('committed drops saved entries but keeps the unsaved ones', () => {
    const d0 = run(place, move);
    const [first] = changesOf(d0);
    const d = draftReducer(d0, { type: 'committed', keys: [first.key] });
    expect(changesOf(d).map((c) => c.op)).toEqual(['move']);
    expect(canUndo(d)).toBe(false);
  });

  test('a no-op action (same position) is not added to the history', () => {
    const d = run({ type: 'move', kind: 'ac', id: 1, x_m: AC1.x_m, y_m: AC1.y_m, current: AC1 });
    expect(canUndo(d)).toBe(false);
  });
});

describe('summary and defaults', () => {
  test('summarize counts each kind of change in Thai', () => {
    const d = run(
      { type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 },
      { type: 'move', kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25, current: S1 },
      { type: 'placeSensor', sensor: S9, roomId: ROOM_ID, x_m: 1, y_m: 1 },
      { type: 'disableAc', id: 2, current: AC2 },
    );
    expect(summarize(changesOf(d))).toBe('เพิ่มแอร์ 1, ปิดใช้งานแอร์ 1, วางเซนเซอร์ 1, ย้ายเซนเซอร์ 1');
    expect(summarize([])).toBe('');
  });

  test('each change has a Thai label naming the item', () => {
    const d = run(
      { type: 'placeAc', code: 'AC-3', name: 'แอร์ 3', x_m: 12, y_m: 2 },
      { type: 'move', kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25, current: S1 },
    );
    expect(changesOf(d).map((c) => c.label)).toEqual(['เพิ่มแอร์ AC-3', 'ย้ายเซนเซอร์ โต๊ะกลาง']);
  });

  test('nextAcDefaults picks the next free AC-n, counting draft ACs too', () => {
    expect(nextAcDefaults([])).toEqual({ code: 'AC-1', name: 'แอร์ 1' });
    expect(nextAcDefaults([AC1, AC2])).toEqual({ code: 'AC-3', name: 'แอร์ 3' });
    expect(nextAcDefaults([AC1, { ...AC2, code: 'AC-7' }, { id: 'new-1', code: 'X' }])).toEqual({ code: 'AC-8', name: 'แอร์ 8' });
  });
});

describe('3D model alignment (draft, saved only on บันทึก)', () => {
  const ROOM = { id: 1, model3d_path: 'm.glb', model3d_scale: 1, model3d_rotation_y: 0, model3d_offset_x: 0, model3d_offset_z: 0 };
  const align = (fields, room = ROOM) => ({ type: 'setModel', roomId: 1, fields, current: room });

  test('editing alignment makes the draft dirty and shows live through applyDraft(room)', () => {
    const d = run(align({ scale: 2, offset_x: 1.5 }));
    expect(changesOf(d)).toHaveLength(1);
    const view = applyDraft(d.present, { room: ROOM });
    expect(view.room).toMatchObject({ model3d_scale: 2, model3d_rotation_y: 0, model3d_offset_x: 1.5, model3d_offset_z: 0 });
    expect(ROOM.model3d_scale).toBe(1); // server copy untouched
  });

  test('without edits the room is returned as it is', () => {
    expect(applyDraft(initialDraft().present, { room: ROOM }).room).toBe(ROOM);
  });

  test('the save request is one PATCH /api/rooms/:id with only the changed fields', () => {
    const d = run(align({ scale: 2 }), align({ rotation_y: 90 }), align({ offset_z: -1 }));
    const [c] = changesOf(d);
    expect(changesOf(d)).toHaveLength(1);
    expect(c).toMatchObject({ kind: 'model', method: 'PATCH', url: '/api/rooms/1', label: 'ปรับตำแหน่งโมเดล 3D' });
    expect(c.body).toEqual({ model3d_scale: 2, model3d_rotation_y: 90, model3d_offset_z: -1 });
    expect(summarize(changesOf(d))).toBe('ปรับตำแหน่งโมเดล 3D 1');
  });

  test('putting every value back means no change; null server values count as defaults', () => {
    const bare = { id: 1, model3d_path: 'm.glb', model3d_scale: null, model3d_rotation_y: null, model3d_offset_x: null, model3d_offset_z: null };
    const d = run(align({ scale: 2 }, bare), align({ scale: 1 }, bare));
    expect(changesOf(d)).toHaveLength(0);
  });

  test('undo / redo / reset cover alignment like any other edit', () => {
    let d = run(align({ scale: 2 }));
    d = draftReducer(d, { type: 'undo' });
    expect(changesOf(d)).toHaveLength(0);
    d = draftReducer(d, { type: 'redo' });
    expect(changesOf(d)).toHaveLength(1);
    d = draftReducer(d, { type: 'reset' });
    expect(changesOf(d)).toHaveLength(0);
  });

  test('dropModel (new upload / delete) forgets the alignment edit of that room', () => {
    const d = draftReducer(run(align({ scale: 2 })), { type: 'dropModel', roomId: 1 });
    expect(changesOf(d)).toHaveLength(0);
  });

  test('only the alignment fields are accepted (scale, rotation, offset x/y/z)', () => {
    const d = run(align({ scale: 2, plan2d_path: 'x', name: 'hack' }));
    expect(changesOf(d)[0].body).toEqual({ model3d_scale: 2 });
    const y = run(align({ offset_y: -0.4 }));
    expect(changesOf(y)[0].body).toEqual({ model3d_offset_y: -0.4 });
    expect(applyDraft(y.present, { room: ROOM }).room.model3d_offset_y).toBe(-0.4);
  });

  test('replaceModel (a new upload) is ONE history step: drops the old edit and starts from the computed placement', () => {
    const fresh = { ...ROOM, model3d_path: 'new.glb' };
    const old = run(align({ scale: 2 }));
    const d = draftReducer(old, { type: 'replaceModel', roomId: 1, fields: { scale: 1, rotation_y: 0, offset_x: 3, offset_y: -1, offset_z: 2 }, current: fresh });
    expect(d.past).toHaveLength(old.past.length + 1);
    expect(changesOf(d)[0].body).toEqual({ model3d_offset_x: 3, model3d_offset_y: -1, model3d_offset_z: 2 });
    const undone = draftReducer(d, { type: 'undo' });
    expect(undone.present).toBe(old.present); // one undo = back to before the upload
    expect(draftReducer(undone, { type: 'redo' }).present).toBe(d.present);
  });

  describe('a newly chosen model file is part of the draft (g3-floorplan: nothing reaches the server before บันทึก)', () => {
    const FIELDS = { scale: 1, rotation_y: 0, offset_x: 3, offset_y: -1, offset_z: 2 };
    const pick = (room = ROOM) => ({ type: 'replaceModel', roomId: 1, fields: FIELDS, current: room, file: { id: 7, name: 'room.glb' } });

    test('listChanges gives ONE upload request carrying the file token and the whole alignment', () => {
      const d = run(pick());
      const [c] = changesOf(d);
      expect(changesOf(d)).toHaveLength(1);
      expect(c).toMatchObject({ kind: 'model', op: 'upload', method: 'POST', url: '/api/rooms/1/model3d', fileId: 7, fileName: 'room.glb' });
      expect(c.label).toBe('อัปโหลดโมเดล 3D room.glb พร้อมตำแหน่ง');
      expect(c.body).toEqual({ model3d_scale: 1, model3d_rotation_y: 0, model3d_offset_x: 3, model3d_offset_y: -1, model3d_offset_z: 2 });
      expect(summarize(changesOf(d))).toBe('อัปโหลดโมเดล 3D 1');
    });

    test('it stays dirty even when the alignment equals the old one (the file itself is the change)', () => {
      const d = run({ ...pick(), fields: { scale: 1, rotation_y: 0, offset_x: 0, offset_y: 0, offset_z: 0 } });
      expect(changesOf(d)).toHaveLength(1);
    });

    test('the view shows a draft path (and the blob url given for it) until the draft is saved', () => {
      const d = run(pick());
      const v = applyDraft(d.present, { room: ROOM, modelFiles: { 7: 'blob:abc' } }).room;
      expect(v).toMatchObject({ model3d_path: 'draft:7', model3d_url: 'blob:abc', model3d_offset_x: 3 });
      expect(ROOM.model3d_path).toBe('m.glb');
      expect(applyDraft(d.present, { room: ROOM }).room.model3d_url).toBeUndefined();
    });

    test('later alignment edits keep the file; undo drops the whole pick in one step', () => {
      const d = run(pick(), align({ scale: 2 }));
      expect(changesOf(d)[0]).toMatchObject({ op: 'upload', fileId: 7, body: expect.objectContaining({ model3d_scale: 2 }) });
      const back = draftReducer(draftReducer(d, { type: 'undo' }), { type: 'undo' });
      expect(changesOf(back)).toHaveLength(0);
    });

    test('a pick works for a room that had no model at all', () => {
      const bare = { id: 1, model3d_path: null };
      const d = run(pick(bare));
      expect(changesOf(d)[0]).toMatchObject({ op: 'upload', fileId: 7 });
    });
  });

  test('replaceModel with no earlier edit is still one undo step; with no fresh room it just drops', () => {
    const d = draftReducer(initialDraft(), { type: 'replaceModel', roomId: 1, fields: { offset_x: 1 }, current: ROOM });
    expect(d.past).toHaveLength(1);
    expect(changesOf(draftReducer(d, { type: 'undo' }))).toHaveLength(0);
    const none = draftReducer(run(align({ scale: 2 })), { type: 'replaceModel', roomId: 1, fields: { offset_x: 1 }, current: null });
    expect(changesOf(none)).toHaveLength(0);
  });
});

describe('AC kind (cassette | wall) in the draft', () => {
  const WALL_AC = { id: 3, code: 'AC-W', name: 'แอร์ผนัง', x_m: 0, y_m: 3, active: 1, kind: 'wall', facing_deg: 0, mount_height_m: 2.2 };
  const WALL_FIELDS = { kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 };

  test('placeAc with kind wall -> POST carries kind, facing and height; a cassette POST does not', () => {
    const d = run({ type: 'placeAc', code: 'W', name: 'W', ...WALL_FIELDS });
    expect(view(d).acs[2]).toMatchObject({ kind: 'wall', facing_deg: 0, mount_height_m: 2.2, draft: true });
    expect(changesOf(d)[0].body).toEqual({ code: 'W', name: 'W', ...WALL_FIELDS });
    const c = run({ type: 'placeAc', code: 'C', name: 'C', x_m: 5, y_m: 3 });
    expect(changesOf(c)[0].body).toEqual({ code: 'C', name: 'C', x_m: 5, y_m: 3 });
  });

  test('switching an AC to wall is one edit with kind, position, facing and height; undo takes it back', () => {
    let d = run({ type: 'updateFields', kind: 'ac', id: 1, fields: WALL_FIELDS, current: AC1 });
    const [c] = changesOf(d);
    expect(c).toMatchObject({ op: 'edit', method: 'PATCH', url: '/api/ac-units/1', body: { kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 } });
    expect(view(d).acs[0]).toMatchObject({ kind: 'wall', facing_deg: 0, mount_height_m: 2.2, draft: true });
    d = draftReducer(d, { type: 'undo' });
    expect(changesOf(d)).toEqual([]);
  });

  test('switching back to cassette clears facing and height; wall -> cassette -> wall with the same values is no change', () => {
    const toCassette = { type: 'updateFields', kind: 'ac', id: 3, fields: { kind: 'cassette', facing_deg: null, mount_height_m: null }, current: WALL_AC };
    const d = run(toCassette);
    expect(changesOf(d)[0].body).toEqual({ kind: 'cassette', facing_deg: null, mount_height_m: null });
    expect(view(d, [WALL_AC]).acs[0]).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
    const back = draftReducer(d, { type: 'updateFields', kind: 'ac', id: 3, fields: { kind: 'wall', facing_deg: 0, mount_height_m: 2.2 }, current: WALL_AC });
    expect(changesOf(back)).toEqual([]);
  });

  test('moving a wall AC along/between walls (x, y, facing) is a "move"; the height alone is an "edit"', () => {
    const moved = run({ type: 'move', kind: 'ac', id: 3, x_m: 5, y_m: 0, facing_deg: 90, current: WALL_AC });
    expect(changesOf(moved).map(({ op, body }) => ({ op, body }))).toEqual([{ op: 'move', body: { x_m: 5, y_m: 0, facing_deg: 90 } }]);
    const higher = run({ type: 'updateFields', kind: 'ac', id: 3, fields: { mount_height_m: 2.6 }, current: WALL_AC });
    expect(changesOf(higher).map(({ op, body }) => ({ op, body }))).toEqual([{ op: 'edit', body: { mount_height_m: 2.6 } }]);
  });

  test('a plain move of a cassette still sends only x/y', () => {
    const d = run({ type: 'move', kind: 'ac', id: 1, x_m: 4, y_m: 2, current: AC1 });
    expect(changesOf(d)[0].body).toEqual({ x_m: 4, y_m: 2 });
  });
});
