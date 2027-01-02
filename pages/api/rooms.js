import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';
import { userRooms, isDm, dmParts } from '../../lib/access';

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method Not Allowed' }); }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });
  const userId = Number(decoded.userId);

  try {
    const ids = await userRooms(pool, userId);
    const ph = ids.map(() => '?').join(',');

    const [stats] = await pool.query(
      `SELECT room_id AS roomId, MAX(id) AS lastId FROM messages WHERE room_id IN (${ph}) GROUP BY room_id`, ids
    );
    const [unread] = await pool.query(
      `SELECT m.room_id AS roomId, COUNT(*) AS cnt
       FROM messages m LEFT JOIN room_reads rr ON rr.room_id=m.room_id AND rr.user_id=?
       WHERE m.room_id IN (${ph}) AND m.id > COALESCE(rr.last_read_id,0) AND m.user_id <> ? AND m.deleted=0
       GROUP BY m.room_id`,
      [userId, ...ids, userId]
    );
    const [reads] = await pool.query(
      `SELECT room_id AS roomId, user_id AS userId, last_read_id AS lastReadId FROM room_reads WHERE room_id IN (${ph})`, ids
    );
    const lastIds = stats.map((s) => s.lastId).filter(Boolean);
    let lasts = [];
    if (lastIds.length) {
      const ph2 = lastIds.map(() => '?').join(',');
      [lasts] = await pool.query(
        `SELECT id, room_id AS roomId, user_id AS userId, username,
                CASE WHEN deleted=1 THEN '' ELSE text END AS text,
                CASE WHEN deleted=1 THEN NULL ELSE image_url END AS imageUrl,
                deleted, created_at AS createdAt
         FROM messages WHERE id IN (${ph2})`, lastIds
      );
    }

    const peerIds = [...new Set(ids.filter(isDm).flatMap(dmParts).filter((x) => x !== userId))];
    let peers = [];
    if (peerIds.length) {
      const ph3 = peerIds.map(() => '?').join(',');
      [peers] = await pool.query(`SELECT id, username FROM users WHERE id IN (${ph3})`, peerIds);
    }

    const online = global.__onlineUsers ? [...global.__onlineUsers.keys()].map(Number) : [];
    const uMap = new Map(unread.map((u) => [u.roomId, Number(u.cnt)]));
    const lMap = new Map(lasts.map((l) => [l.roomId, l]));
    const sMap = new Map(stats.map((s) => [s.roomId, Number(s.lastId)]));

    const rooms = ids.map((roomId) => {
      const last = lMap.get(roomId) || null;
      const dm = isDm(roomId);
      const peerId = dm ? dmParts(roomId).find((x) => x !== userId) : null;
      const peer = peerId ? peers.find((p) => Number(p.id) === peerId) : null;
      const peerRead = dm ? reads.find((r) => r.roomId === roomId && Number(r.userId) === peerId) : null;
      let preview = '';
      if (last) {
        if (last.deleted) preview = 'Сообщение удалено';
        else if (last.text) preview = last.text;
        else if (last.imageUrl) preview = '📷 Фото';
      }
      return {
        roomId,
        type: dm ? 'dm' : 'room',
        title: dm ? (peer ? (peer.username === 'system' ? 'Оповещения' : peer.username) : 'Диалог') : roomId,
        peer: peer ? { id: Number(peer.id), username: peer.username } : null,
        peerReadId: peerRead ? Number(peerRead.lastReadId) : 0,
        unreadCount: uMap.get(roomId) || 0,
        lastId: sMap.get(roomId) || 0,
        lastMessage: last ? { ...last, preview } : null,
        online: peerId ? online.includes(peerId) : false,
      };
    });

    rooms.sort((a, b) => b.lastId - a.lastId);
    res.status(200).json({ rooms, online });
  } catch (e) {
    console.error('rooms error:', e);
    res.status(500).json({ error: 'Ошибка базы данных' });
  }
}