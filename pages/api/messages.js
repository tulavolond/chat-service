import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';
import { canAccess, userRooms } from '../../lib/access';

let colCache = null;
async function cols() {
  if (colCache) return colCache;
  const [r] = await pool.query(
    "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='messages'"
  );
  colCache = new Set(r.map((x) => x.c));
  return colCache;
}

function selectOf(set) {
  const hasImg = set.has('image_url');
  const hasFull = set.has('image_full_url');
  const hasDel = set.has('deleted');
  const hasEdit = set.has('edited_at');
  const hasFile = set.has('file_url');
  const imgExpr = hasImg ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE image_url END' : 'image_url') : 'NULL';
  const fullExpr = hasFull ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE image_full_url END' : 'image_full_url') : 'NULL';
  const fileExpr = hasFile ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE file_url END' : 'file_url') : 'NULL';
  const fileNameExpr = hasFile && set.has('file_name') ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE file_name END' : 'file_name') : 'NULL';
  const fileSizeExpr = hasFile && set.has('file_size') ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE file_size END' : 'file_size') : 'NULL';
  const fileMimeExpr = hasFile && set.has('file_mime') ? (hasDel ? 'CASE WHEN deleted=1 THEN NULL ELSE file_mime END' : 'file_mime') : 'NULL';
  return `id, room_id AS roomId, user_id AS userId, username,
    ${hasDel ? "CASE WHEN deleted=1 THEN '' ELSE text END" : 'text'} AS text,
    ${imgExpr} AS imageUrl,
    ${fullExpr} AS imageFullUrl,
    ${fileExpr} AS fileUrl,
    ${fileNameExpr} AS fileName,
    ${fileSizeExpr} AS fileSize,
    ${fileMimeExpr} AS fileMime,
    ${hasDel ? 'deleted' : '0'} AS deleted,
    ${hasEdit ? 'edited_at' : 'NULL'} AS editedAt,
    created_at AS createdAt`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });
  const userId = decoded.userId;

  try {
    const set = await cols();
    const SELECT = selectOf(set);
    const notDeleted = set.has('deleted') ? ' AND deleted=0' : '';

    const q = String(req.query.q || '').trim();
    if (q) {
      const rooms = await userRooms(pool, userId);
      if (!rooms.length) return res.status(200).json({ messages: [] });
      const ph = rooms.map(() => '?').join(',');
      const [rows] = await pool.query(
        `SELECT ${SELECT} FROM messages WHERE room_id IN (${ph})${notDeleted} AND text LIKE ? ORDER BY id DESC LIMIT 60`,
        [...rooms, `%${q}%`]
      );
      return res.status(200).json({ messages: rows.reverse() });
    }

    const roomId = String(req.query.roomId || '').trim();
    if (!roomId) return res.status(400).json({ error: 'roomId is required' });
    if (!(await canAccess(pool, userId, roomId))) return res.status(403).json({ error: 'Нет доступа к комнате' });

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const before = req.query.before ? new Date(req.query.before) : null;

    let rows;
    if (before && !isNaN(before.getTime())) {
      const [r] = await pool.query(
        `SELECT ${SELECT} FROM messages WHERE room_id=? AND created_at < ? ORDER BY id DESC LIMIT ${limit}`,
        [roomId, before]
      );
      rows = r;
    } else {
      const [r] = await pool.query(`SELECT ${SELECT} FROM messages WHERE room_id=? ORDER BY id DESC LIMIT ${limit}`, [roomId]);
      rows = r;
    }
    rows.reverse();
    res.status(200).json({ messages: rows });
  } catch (e) {
    console.error('messages error:', e);
    res.status(500).json({ error: 'db error' });
  }
}