import { test, expect, vi, describe } from 'vitest';
import { createFloorEditor } from './floorEditor.js';

const room = { width_m: 23.88, depth_m: 6.31 };
const sensor = { sensorId: 7, name: 'โต๊ะกลาง', x_m: 6, y_m: 3 };

function setup(tool) {
  const onPlace = vi.fn();
  const onMove = vi.fn();
  const onChange = vi.fn();
  const ed = createFloorEditor({ room, tool, onPlace, onMove, onChange });
  return { ed, onPlace, onMove, onChange };
}
const at = (clientX, clientY, button = 0) => ({ clientX, clientY, button });

describe('placing', () => {
  test('a click on the floor places at hit.x / hit.z, clamped and rounded', () => {
    const { ed, onPlace } = setup('place-sensor');
    ed.pointerDown(at(100, 100));
    ed.pointerUp(at(102, 101), { x: 11.944, z: 1.6123 });
    expect(onPlace).toHaveBeenCalledWith({ x_m: 11.94, y_m: 1.61 });
  });

  test('a hit just outside the wall is clamped onto the room edge', () => {
    const { ed, onPlace } = setup('place-sensor');
    ed.pointerDown(at(100, 100));
    ed.pointerUp(at(100, 100), { x: -0.2, z: 6.4 });
    expect(onPlace).toHaveBeenCalledWith({ x_m: 0, y_m: 6.31 });
  });

  test('an orbit drag (pointer moved) does not place', () => {
    const { ed, onPlace } = setup('place-sensor');
    ed.pointerDown(at(100, 100));
    ed.pointerUp(at(180, 120), { x: 5, z: 3 });
    expect(onPlace).not.toHaveBeenCalled();
  });

  test('clicking far outside the room or into the sky does not place', () => {
    const { ed, onPlace } = setup('place-ac');
    ed.pointerDown(at(1, 1));
    ed.pointerUp(at(1, 1), { x: -5, z: 3 });
    ed.pointerDown(at(1, 1));
    ed.pointerUp(at(1, 1), null);
    expect(onPlace).not.toHaveBeenCalled();
  });

  test('right/middle button never places', () => {
    const { ed, onPlace } = setup('place-sensor');
    ed.pointerDown(at(100, 100, 2));
    ed.pointerUp(at(100, 100), { x: 5, z: 3 });
    expect(onPlace).not.toHaveBeenCalled();
  });

  test('hovering shows the ghost position, which disappears outside the room', () => {
    const { ed, onChange } = setup('place-sensor');
    ed.pointerMove({ x: 2.345, z: 1 });
    expect(ed.state.pointer).toEqual({ x_m: 2.35, y_m: 1 });
    expect(onChange).toHaveBeenLastCalledWith({ pointer: { x_m: 2.35, y_m: 1 }, drag: null });
    ed.pointerMove({ x: 50, z: 1 });
    expect(ed.state.pointer).toBeNull();
    ed.pointerMove({ x: 2, z: 1 });
    ed.leave();
    expect(ed.state.pointer).toBeNull();
  });

  test('without a placing tool nothing is tracked or placed', () => {
    const { ed, onPlace, onChange } = setup(null);
    ed.pointerMove({ x: 2, z: 1 });
    ed.pointerDown(at(1, 1));
    ed.pointerUp(at(1, 1), { x: 2, z: 1 });
    expect(ed.state.pointer).toBeNull();
    expect(onPlace).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('moving', () => {
  test('drag a sensor along the floor and PATCH-callback on release', () => {
    const { ed, onMove } = setup('move');
    expect(ed.startDrag(sensor)).toBe(true);
    expect(ed.state.drag).toMatchObject({ id: 7, x_m: 6, y_m: 3 });
    ed.pointerMove({ x: 9.876, z: 2.001 });
    expect(ed.state.drag).toMatchObject({ id: 7, x_m: 9.88, y_m: 2 });
    expect(ed.state.pointer).toEqual({ x_m: 9.88, y_m: 2 });
    expect(ed.pointerUp(at(0, 0), { x: 9.876, z: 2.001 })).toBe('drop');
    expect(onMove).toHaveBeenCalledWith({ kind: 'sensor', id: 7, x_m: 9.88, y_m: 2 });
    expect(ed.state).toEqual({ pointer: null, drag: null });
  });

  test('dragging past the wall clamps to the room', () => {
    const { ed, onMove } = setup('move');
    ed.startDrag(sensor);
    ed.pointerMove({ x: 40, z: -3 });
    ed.pointerUp(at(0, 0), null);
    expect(onMove).toHaveBeenCalledWith({ kind: 'sensor', id: 7, x_m: 23.88, y_m: 0 });
  });

  test('a press on a sensor without moving does not save', () => {
    const { ed, onMove } = setup('move');
    ed.startDrag(sensor);
    ed.pointerUp(at(0, 0), { x: 6, z: 3 });
    expect(onMove).not.toHaveBeenCalled();
  });

  test('a ray that misses the floor keeps the last position', () => {
    const { ed } = setup('move');
    ed.startDrag(sensor);
    ed.pointerMove({ x: 8, z: 2 });
    ed.pointerMove(null);
    expect(ed.state.drag).toMatchObject({ x_m: 8, y_m: 2 });
  });

  test('drag only starts with the move tool', () => {
    const { ed } = setup('place-sensor');
    expect(ed.startDrag(sensor)).toBe(false);
    expect(ed.state.drag).toBeNull();
  });

  test('cancel drops a drag without saving', () => {
    const { ed, onMove } = setup('move');
    ed.startDrag(sensor);
    ed.pointerMove({ x: 8, z: 2 });
    ed.cancel();
    ed.pointerUp(at(0, 0), { x: 8, z: 2 });
    expect(onMove).not.toHaveBeenCalled();
    expect(ed.state).toEqual({ pointer: null, drag: null });
  });
});

test('setOptions switches the tool and clears any ghost', () => {
  const { ed, onPlace } = setup('place-sensor');
  ed.pointerMove({ x: 2, z: 1 });
  ed.setOptions({ tool: null });
  expect(ed.state.pointer).toBeNull();
  ed.pointerDown(at(1, 1));
  ed.pointerUp(at(1, 1), { x: 2, z: 1 });
  expect(onPlace).not.toHaveBeenCalled();
});
