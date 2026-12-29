import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';
import { dmRoomId } from '../../lib/access';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });

  const me = Number(decoded.userId);
  const peerId = Number(req.body && req.body.peerId);
  if (!peerId || peerId === me) return res.status(400).json({ error: 'Некорректный собеседник' });

  try {
    const [rows] = await pool.execute("SELECT id, username FROM users WHERE id=? AND username <> 'system'", [peerId]);
    if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });

    const roomId = dmRoomId(me, peerId);
    await pool.execute('INSERT IGNORE INTO room_members (room_id, user_id) VALUES (?, ?), (?, ?)', [
      roomId, me, roomId, peerId,
    ]);

    if (global.__io) {
      for (const [, s] of global.__io.sockets.sockets) {
        const uid = Number(s.data && s.data.user && s.data.user.id);
        if (uid === me || uid === peerId) s.join(roomId);
      }
    }
    res.status(200).json({ roomId, peer: { id: Number(rows[0].id), username: rows[0].username } });
  } catch (e) {
    console.error('dm error:', e);
    res.status(500).json({ error: 'db error' });
  }
}