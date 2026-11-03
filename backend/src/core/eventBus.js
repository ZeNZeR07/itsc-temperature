import { EventEmitter } from 'node:events';

export function createEventBus() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  return {
    emit(name, payload) {
      emitter.emit(name, payload);
    },
    on(name, handler) {
      const wrapped = (payload) => {
        try {
          const r = handler(payload);
          if (r && typeof r.catch === 'function') {
            r.catch((err) => console.error(`eventBus handler for "${name}" rejected:`, err));
          }
        } catch (err) {
          console.error(`eventBus handler for "${name}" threw:`, err);
        }
      };
      emitter.on(name, wrapped);
      return () => emitter.off(name, wrapped);
    },
  };
}
