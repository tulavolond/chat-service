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
  const hasImg = set.has('image_url'), hasFull = set.has('image_full_url');
  const hasDel = set.has('deleted'), hasEdit = set.has('edited_at');
  const hasFile = set.has('file_url'), hasAud = set.has('audio_url'), hasPin = set.has('pinned');
  const guard = (expr) => (hasDel ? `CASE WHEN deleted=1 THEN NULL ELSE ${expr} END` : expr);
  const opt = (ok, expr) => (ok ? guard(expr) : 'NULL');
  return `id, room_id AS roomId, user_id AS userId, username,
    ${hasDel ? "CASE WHEN deleted=1 THEN '' ELSE text END" : 'text'} AS text,
    ${opt(hasImg, 'image_url')} AS imageUrl,
    ${opt(hasFull, 'image_full_url')} AS imageFullUrl,
    ${opt(hasFile, 'file_url')} AS fileUrl,
    ${opt(hasFile && set.has('file_name'), 'file_name')} AS fileName,
    ${opt(hasFile && set.has('file_size'), 'file_size')} AS fileSize,
    ${opt(hasFile && set.has('file_mime'), 'file_mime')} AS fileMime,
    ${opt(hasAud, 'audio_url')} AS audioUrl,
    ${opt(hasAud && set.has('audio_duration'), 'audio_duration')} AS audioDuration,
    ${opt(set.has('expires_at'), 'expires_at')} AS expiresAt,
    ${set.has('keep_file') ? 'keep_file' : '0'} AS keepFile,
    ${set.has('file_expired') ? 'file_expired' : '0'} AS fileExpired,
    ${hasPin ? 'pinned' : '0'} AS pinned,
    ${hasPin && set.has('pinned_at') ? 'pinned_at' : 'NULL'} AS pinnedAt,
    ${hasDel ? 'deleted' : '0'} AS deleted,
    ${hasEdit ? 'edited_at' : 'NULL'} AS editedAt,
    created_at AS createdAt`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method Not Allowed' }); }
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
      if (!rooms.length) return res.status(200).json({ messages: [], pinned: [] });
      const ph = rooms.map(() => '?').join(',');
      const [rows] = await pool.query(
        `SELECT ${SELECT} FROM messages WHERE room_id IN (${ph})${notDeleted} AND text LIKE ? ORDER BY id DESC LIMIT 60`,
        [...rooms, `%${q}%`]
      );
      return res.status(200).json({ messages: rows.reverse(), pinned: [] });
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

    let pinned = [];
    if (set.has('pinned')) {
      const [p] = await pool.query(
        `SELECT ${SELECT} FROM messages WHERE room_id=? AND pinned=1${notDeleted} ORDER BY pinned_at DESC, id DESC LIMIT 5`,
        [roomId]
      );
      pinned = p;
    }
    res.status(200).json({ messages: rows, pinned });
  } catch (e) {
    console.error('messages error:', e);
    res.status(500).json({ error: 'db error' });
  }
}