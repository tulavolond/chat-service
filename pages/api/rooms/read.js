import pool from '../../../lib/db';
import { verifyToken } from '../../../lib/auth';
import { canAccess } from '../../../lib/access';

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method Not Allowed' }); }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });

  const userId = Number(decoded.userId);
  const roomId = String((req.body && req.body.roomId) || '').trim();
  const lastId = Number(req.body && req.body.lastMessageId);
  if (!roomId || !lastId || lastId < 1) return res.status(400).json({ error: 'roomId и lastMessageId обязательны' });

  try {
    if (!(await canAccess(pool, userId, roomId))) return res.status(403).json({ error: 'Нет доступа к комнате' });
    await pool.execute(
      `INSERT INTO room_reads (user_id, room_id, last_read_id) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE last_read_id = GREATEST(last_read_id, ?)`,
      [userId, roomId, lastId, lastId]
    );
    const [r] = await pool.execute('SELECT last_read_id AS v FROM room_reads WHERE user_id=? AND room_id=?', [userId, roomId]);
    const value = Number(r[0]?.v || lastId);
    if (global.__io) global.__io.to(roomId).emit('readReceipt', { roomId, userId, lastReadId: value });
    res.status(200).json({ ok: true, lastReadId: value });
  } catch (e) {
    console.error('read error:', e);
    res.status(500).json({ error: 'db error' });
  }
}