export function isDm(roomId) {
  return /^dm-\d+-\d+$/.test(String(roomId || ''));
}

export function dmRoomId(a, b) {
  const [x, y] = [Number(a), Number(b)].sort((p, q) => p - q);
  return `dm-${x}-${y}`;
}

export function dmParts(roomId) {
  const m = /^dm-(\d+)-(\d+)$/.exec(String(roomId || ''));
  return m ? [Number(m[1]), Number(m[2])] : [];
}

export async function canAccess(pool, userId, roomId) {
  if (!roomId) return false;
  if (!isDm(roomId)) return true;
  if (!dmParts(roomId).includes(Number(userId))) return false;
  const [rows] = await pool.execute(
    'SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1',
    [roomId, userId]
  );
  return rows.length > 0;
}

export async function userRooms(pool, userId) {
  const [pub] = await pool.execute(
    "SELECT DISTINCT room_id AS roomId FROM messages WHERE room_id NOT LIKE 'dm-%'"
  );
  const [dm] = await pool.execute('SELECT room_id AS roomId FROM room_members WHERE user_id=?', [userId]);
  return [...new Set(['general', ...pub.map((r) => r.roomId), ...dm.map((r) => r.roomId)])];
}