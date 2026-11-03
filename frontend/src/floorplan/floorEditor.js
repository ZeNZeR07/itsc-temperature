import { floorHitToMetres, isClick, isNearRoom } from './coords.js';

const PLACE_TOOLS = new Set(['place-sensor', 'place-ac']);

/**
 * Framework-free state machine behind 3D editing. The 3D layer feeds it pointer events plus the point where
 * the pointer ray meets the floor plane (`hit` = {x, z} or null); it decides when to place, drag and save.
 *  - placing tool: hover -> ghost `pointer`; a click (not an orbit drag) on the floor -> onPlace({x_m, y_m}).
 *  - 'move' tool: startDrag(sensor) -> pointerMove(hit)* -> pointerUp -> onMove({kind, id, x_m, y_m}).
 * onChange({pointer, drag}) fires whenever the visible state changes.
 */
export function createFloorEditor(options) {
  let opts = { ...options };
  let down = null;
  let state = { pointer: null, drag: null };

  const placing = () => PLACE_TOOLS.has(opts.tool);
  function set(next) {
    state = { ...state, ...next };
    opts.onChange?.(state);
  }

  return {
    get state() {
      return state;
    },

    setOptions(next) {
      const toolChanged = 'tool' in next && next.tool !== opts.tool;
      opts = { ...opts, ...next };
      if (toolChanged) {
        down = null;
        if (state.pointer || state.drag) set({ pointer: null, drag: null });
      }
    },

    pointerDown(ev) {
      down = ev.button === 0 || ev.button == null ? { clientX: ev.clientX, clientY: ev.clientY } : null;
    },

    startDrag(sensor) {
      if (opts.tool !== 'move') return false;
      down = null;
      set({ drag: { kind: 'sensor', id: sensor.sensorId, x_m: sensor.x_m, y_m: sensor.y_m, moved: false }, pointer: { x_m: sensor.x_m, y_m: sensor.y_m } });
      return true;
    },

    pointerMove(hit) {
      if (state.drag) {
        if (!hit) return;
        const p = floorHitToMetres(opts.room, hit);
        set({ drag: { ...state.drag, ...p, moved: true }, pointer: p });
      } else if (placing()) {
        const p = isNearRoom(opts.room, hit) ? floorHitToMetres(opts.room, hit) : null;
        if (p?.x_m !== state.pointer?.x_m || p?.y_m !== state.pointer?.y_m) set({ pointer: p });
      }
    },

    pointerUp(ev, hit) {
      const start = down;
      down = null;
      if (state.drag) {
        const d = state.drag;
        set({ drag: null, pointer: null });
        if (d.moved) opts.onMove?.({ kind: d.kind, id: d.id, x_m: d.x_m, y_m: d.y_m });
        return 'drop';
      }
      if (placing() && isClick(start, ev) && isNearRoom(opts.room, hit)) {
        opts.onPlace?.(floorHitToMetres(opts.room, hit));
        return 'place';
      }
      return null;
    },

    leave() {
      if (!state.drag && state.pointer) set({ pointer: null });
    },

    cancel() {
      down = null;
      if (state.pointer || state.drag) set({ pointer: null, drag: null });
    },
  };
}
