// Hint under the 3D view. Phones have no right button or wheel, so they get their own wording.
export function hint3d(coarse) {
  return coarse
    ? 'ลากนิ้วเดียวเพื่อหมุน · ลากสองนิ้วเพื่อเลื่อน · จีบสองนิ้วเพื่อซูม'
    : 'ลากเพื่อหมุน · คลิกขวาลากเพื่อเลื่อน · เลื่อนล้อเมาส์เพื่อซูม';
}
