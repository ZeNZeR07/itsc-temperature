// Keeps the current centre selection only while that centre is still in the (live) list; an archived or unknown
// selection falls back to the first centre, or null (empty state) when there are none.
export function pickRoomId(current, rooms) {
  if (current != null && current !== '' && rooms.some((r) => String(r.id) === String(current))) return current;
  return rooms[0]?.id ?? null;
}

// Centre name as shown on history pages (incidents etc.): a deleted centre keeps its name, marked.
export function roomLabel(target) {
  if (!target?.roomName) return '-';
  return target.roomArchived ? `${target.roomName} (ลบแล้ว)` : target.roomName;
}
