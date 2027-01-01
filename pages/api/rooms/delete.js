import pool from '../../../lib/db';
import { verifyToken } from '../../../lib/auth';

const ADMIN_EMAIL = 'admin@t2020.ru';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });
  if (String(decoded.email || '').toLowerCase() !== ADMIN_EMAIL) {
    return res.status(403).json({ error: 'Удалять комнаты может только администратор' });
  }

  const roomId = String((req.body && req.body.roomId) || '').trim();
  if (!roomId) return res.status(400).json({ error: 'roomId обязателен' });
  if (roomId.length > 64) return res.status(400).json({ error: 'Слишком长 имя комнаты' });
  if (/^dm-\d+-\d+$/.test(roomId)) return res.status(400).json({ error: 'Личные диалоги не удаляются' });

  try {
    const [cnt] = await pool.execute('SELECT COUNT(*) AS n FROM messages WHERE room_id=?', [roomId]);
    const deletedMessages = Number(cnt[0].n || 0);

    await pool.execute('DELETE FROM messages WHERE room_id=?', [roomId]);
    await pool.execute('DELETE FROM room_reads WHERE room_id=?', [roomId]);
    await pool.execute('DELETE FROM room_members WHERE room_id=?', [roomId]);

    if (global.__io) {
      global.__io.in(roomId).socketsLeave(roomId);
      global.__io.emit('roomDeleted', { roomId, deletedMessages, by: decoded.username || 'admin' });
    }

    res.status(200).json({ ok: true, roomId, deletedMessages });
  } catch (e) {
    console.error('delete room error:', e);
    res.status(500).json({ error: 'Не удалось удалить комнату' });
  }
}