import { useEffect, useState } from 'react';
import { apiFetch } from '../api.js';

// Opening hours of one centre (for the "ศูนย์ปิด" shading) on pages that do not already have the centre list.
// undefined until known, and for a centre that cannot be read: no shading then.
export function useRoomHours(roomId) {
  const [state, setState] = useState({ roomId: null, hours: undefined });
  useEffect(() => {
    if (roomId == null) return undefined;
    let live = true;
    apiFetch(`/api/rooms/${roomId}`)
      .then((d) => live && setState({ roomId, hours: d.room?.hours }))
      .catch(() => live && setState({ roomId, hours: undefined }));
    return () => { live = false; };
  }, [roomId]);
  return roomId != null && state.roomId === roomId ? state.hours : undefined;
}
