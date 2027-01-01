require('dotenv').config();
const { createServer } = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const next = require('next');
const { Server } = require('socket.io');
const mysql = require('mysql2/promise');
const jwt = require('jsonwebtoken');

const dev = process.env.NODE_ENV !== 'production';
const app = next({ dev });
const handle = app.getRequestHandler();
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-key-change-in-production';
const UPLOAD_ROOT = path.join(process.cwd(), 'uploads');
const ADMIN_EMAIL = 'admin@t2020.ru';
const BIG_BYTES = 25 * 1024 * 1024;
const TTL_DAYS = 7;

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.wav': 'audio/wav', '.webm': 'audio/webm', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.webm': 'video/webm',
};

const isDm = (r) => /^dm-\d+-\d+$/.test(String(r || ''));
const dmParts = (r) => {
  const m = /^dm-(\d+)-(\d+)$/.exec(String(r || ''));
  return m ? [Number(m[1]), Number(m[2])] : [];
};

function streamFile(req, res, abs, st, type, inline) {
  const etag = `W/"${st.size}-${Math.round(st.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
  const base = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (!inline) base['Content-Disposition'] = `attachment; filename="${path.basename(abs).replace(/"/g, '')}"`;

  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (!m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }
      if (isNaN(start) || isNaN(end) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
        return;
      }
      end = Math.min(end, st.size - 1);
      res.writeHead(206, {
        ...base,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') { res.end(); return; }
      const s = fs.createReadStream(abs, { start, end });
      s.on('error', () => { try { res.destroy(); } catch (e) {} });
      s.pipe(res);
      return;
    }
  }
  res.writeHead(200, { ...base, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  const s = fs.createReadStream(abs);
  s.on('error', () => { try { res.destroy(); } catch (e) {} });
  s.pipe(res);
}

async function serveUpload(req, res, urlPath) {
  let rel = '';
  try { rel = decodeURIComponent(urlPath.replace(/^\/uploads\/?/, '')); } catch (e) { rel = ''; }
  if (!rel || rel.includes('..') || !/^[A-Za-z0-9._/-]+$/.test(rel)) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad path');
    return;
  }
  const abs = path.join(UPLOAD_ROOT, rel);
  if (!abs.startsWith(UPLOAD_ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
    return;
  }
  try {
    const st = await fsp.stat(abs);
    if (!st.isFile()) throw new Error('not a file');
    const isFileArea = rel.startsWith('files/');
    const type = isFileArea ? 'application/octet-stream' : (MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream');
    streamFile(req, res, abs, st, type, !isFileArea);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

async function ensureSchema(pool) {
  const db = process.env.MYSQL_DB || 'chat_db';
  const has = async (t, c) => {
    const [r] = await pool.execute(
      'SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?',
      [db, t, c]
    );
    return r[0].n > 0;
  };
  const cols = [
    ['image_url', 'image_url VARCHAR(255) DEFAULT NULL'],
    ['deleted', 'deleted TINYINT(1) NOT NULL DEFAULT 0'],
    ['edited_at', 'edited_at DATETIME DEFAULT NULL'],
    ['image_full_url', 'image_full_url VARCHAR(255) DEFAULT NULL'],
    ['file_url', 'file_url VARCHAR(255) DEFAULT NULL'],
    ['file_name', 'file_name VARCHAR(255) DEFAULT NULL'],
    ['file_size', 'file_size BIGINT UNSIGNED DEFAULT NULL'],
    ['file_mime', 'file_mime VARCHAR(120) DEFAULT NULL'],
    ['audio_url', 'audio_url VARCHAR(255) DEFAULT NULL'],
    ['audio_duration', 'audio_duration INT UNSIGNED DEFAULT NULL'],
    ['pinned', 'pinned TINYINT(1) NOT NULL DEFAULT 0'],
    ['pinned_at', 'pinned_at DATETIME DEFAULT NULL'],
    ['expires_at', 'expires_at DATETIME DEFAULT NULL'],
    ['keep_file', 'keep_file TINYINT(1) NOT NULL DEFAULT 0'],
    ['file_expired', 'file_expired TINYINT(1) NOT NULL DEFAULT 0'],
  ];
  for (const [col, ddl] of cols) {
    if (!(await has('messages', col))) {
      await pool.query(`ALTER TABLE messages ADD COLUMN ${ddl}`);
      console.log('schema: + messages.' + col);
    }
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS room_members (
    room_id VARCHAR(64) NOT NULL, user_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_id, user_id), INDEX idx_user (user_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS link_previews (
    url_hash CHAR(32) PRIMARY KEY, url VARCHAR(1000) NOT NULL,
    title VARCHAR(300) DEFAULT NULL, description VARCHAR(600) DEFAULT NULL,
    image VARCHAR(1000) DEFAULT NULL, site_name VARCHAR(120) DEFAULT NULL,
    ok TINYINT(1) NOT NULL DEFAULT 1, fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  for (const d of ['uploads', 'uploads/files', 'uploads/voice', 'uploads/media']) {
    await fsp.mkdir(path.join(process.cwd(), d), { recursive: true });
  }
  console.log(`uploads: ${UPLOAD_ROOT}`);
}

async function cleanupExpired(pool, io) {
  try {
    const [rows] = await pool.execute(
      `SELECT id, room_id AS roomId, file_url AS fileUrl FROM messages
       WHERE file_expired=0 AND keep_file=0 AND expires_at IS NOT NULL AND expires_at < NOW()
         AND file_url LIKE '/uploads/media/%'`
    );
    for (const r of rows) {
      const abs = path.join(UPLOAD_ROOT, String(r.fileUrl).replace(/^\/uploads\//, ''));
      try { await fsp.unlink(abs); } catch (e) {}
      await pool.execute('UPDATE messages SET file_url=NULL, file_expired=1 WHERE id=?', [r.id]);
      if (io) io.to(r.roomId).emit('fileExpired', { id: r.id, roomId: r.roomId });
    }
    if (rows.length) console.log(`cleanup: removed ${rows.length} expired media`);
  } catch (e) { console.error('cleanup error:', e.message); }
}

app.prepare().then(async () => {
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DB || 'chat_db',
    waitForConnections: true, connectionLimit: 100, charset: 'utf8mb4',
  });

  try { await ensureSchema(pool); } catch (e) { console.error('ensureSchema warning:', e.message); }

  const canAccess = async (userId, roomId) => {
    if (!roomId || typeof roomId !== 'string' || roomId.length > 64) return false;
    if (!isDm(roomId)) return true;
    if (!dmParts(roomId).includes(Number(userId))) return false;
    const [r] = await pool.execute('SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1', [roomId, userId]);
    return r.length > 0;
  };
  const userRooms = async (userId) => {
    const [pub] = await pool.execute("SELECT DISTINCT room_id AS roomId FROM messages WHERE room_id NOT LIKE 'dm-%'");
    const [dm] = await pool.execute('SELECT room_id AS roomId FROM room_members WHERE user_id=?', [userId]);
    return [...new Set(['general', ...pub.map((r) => r.roomId), ...dm.map((r) => r.roomId)])];
  };

  const MSG_COLS = `id, room_id AS roomId, user_id AS userId, username, text,
    image_url AS imageUrl, image_full_url AS imageFullUrl,
    file_url AS fileUrl, file_name AS fileName, file_size AS fileSize, file_mime AS fileMime,
    audio_url AS audioUrl, audio_duration AS audioDuration,
    pinned, pinned_at AS pinnedAt, deleted, edited_at AS editedAt, created_at AS createdAt,
    expires_at AS expiresAt, keep_file AS keepFile, file_expired AS fileExpired`;

  const server = createServer((req, res) => {
    const urlPath = String(req.url || '').split('?')[0];
    if (urlPath.startsWith('/uploads/')) { serveUpload(req, res, urlPath); return; }
    handle(req, res);
  });

  const io = new Server(server, { path: '/socket.io', cors: { origin: '*' }, maxHttpBufferSize: 1e6 });
  global.__io = io;
  const online = new Map();
  global.__onlineUsers = online;
  const broadcastPresence = () => io.emit('presence', { online: [...online.keys()].map(Number) });

  cleanupExpired(pool, io);
  setInterval(() => cleanupExpired(pool, io), 60 * 60 * 1000);

  io.use((socket, nxt) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return nxt(new Error('Authentication required'));
    try {
      const d = jwt.verify(token, JWT_SECRET);
      socket.data.user = { id: Number(d.userId), username: d.username, email: d.email };
      socket.data.isWeb = socket.handshake.auth.client === 'web';
      nxt();
    } catch (e) { nxt(new Error('Invalid token')); }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    try {
      const rooms = await userRooms(user.id);
      rooms.forEach((r) => socket.join(r));
      socket.join('user:' + user.id);
      socket.emit('roomsReady', { rooms });
    } catch (e) { console.error('auto-join error:', e); }

    if (socket.data.isWeb) {
      online.set(user.id, (online.get(user.id) || 0) + 1);
      broadcastPresence();
    }

    socket.on('fileExpired', ({ id }) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, fileUrl: null, fileExpired: 1 } : m)));
    });
    socket.on('fileKept', ({ id, keep, expiresAt }) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, keepFile: keep ? 1 : 0, expiresAt } : m)));
    });    

    socket.on('join', async (roomId) => {
      if (await canAccess(user.id, roomId)) { socket.join(roomId); socket.emit('joined', { roomId }); }
      else socket.emit('error', { message: 'Нет доступа к комнате' });
    });
    socket.on('joinAllRooms', async (roomIds) => {
      if (!Array.isArray(roomIds)) return;
      for (const r of roomIds.slice(0, 200)) if (await canAccess(user.id, r)) socket.join(r);
    });
    socket.on('leave', (roomId) => { if (typeof roomId === 'string') socket.leave(roomId); });
    socket.on('typing', async ({ roomId } = {}) => {
      if (await canAccess(user.id, roomId)) socket.to(roomId).emit('userTyping', { roomId, username: user.username });
    });
    socket.on('stopTyping', async ({ roomId } = {}) => {
      if (await canAccess(user.id, roomId)) socket.to(roomId).emit('userStopTyping', { roomId, username: user.username });
    });

    socket.on('readRoom', async ({ roomId, lastMessageId } = {}) => {
      const id = Number(lastMessageId);
      if (!id || !(await canAccess(user.id, roomId))) return;
      try {
        await pool.execute(
          `INSERT INTO room_reads (user_id, room_id, last_read_id) VALUES (?,?,?)
           ON DUPLICATE KEY UPDATE last_read_id = GREATEST(last_read_id, ?)`,
          [user.id, roomId, id, id]
        );
        const [r] = await pool.execute('SELECT last_read_id AS v FROM room_reads WHERE user_id=? AND room_id=?', [user.id, roomId]);
        io.to(roomId).emit('readReceipt', { roomId, userId: user.id, lastReadId: Number(r[0]?.v || id) });
      } catch (e) { console.error('readRoom error:', e); }
    });

    socket.on('sendMessage', async (payload) => {
      try {
        const { roomId, text, imageUrl, imageFullUrl, fileUrl, fileName, fileSize, fileMime, audioUrl, audioDuration, clientId } = payload || {};
        const clean = String(text || '').slice(0, 4000).trim();
        const IMG_RE = /^\/uploads\/\d{4}-\d{2}\/[a-f0-9]{32}\.(jpg|png|webp)$/;
        const FILE_RE = /^\/uploads\/(files|media)\/\d{4}-\d{2}\/[a-f0-9]{32}\.[a-z0-9]{1,8}$/;
        const AUD_RE = /^\/uploads\/voice\/\d{4}-\d{2}\/[a-f0-9]{32}\.(m4a|webm|ogg|mp3|wav)$/;
        let img = imageUrl ? String(imageUrl).slice(0, 255) : null; if (img && !IMG_RE.test(img)) img = null;
        let full = imageFullUrl ? String(imageFullUrl).slice(0, 255) : null; if (full && !IMG_RE.test(full)) full = null;
        let fUrl = fileUrl ? String(fileUrl).slice(0, 255) : null; if (fUrl && !FILE_RE.test(fUrl)) fUrl = null;
        const isMedia = !!fUrl && fUrl.startsWith('/uploads/media/');
        const fName = fUrl ? String(fileName || 'file.bin').slice(0, 180) : null;
        const fSize = fUrl ? Math.max(0, Math.min(Number(fileSize) || 0, 500 * 1024 * 1024)) : null;
        const fMime = fUrl ? String(fileMime || 'application/octet-stream').slice(0, 120) : null;
        let aUrl = audioUrl ? String(audioUrl).slice(0, 255) : null; if (aUrl && !AUD_RE.test(aUrl)) aUrl = null;
        const aDur = aUrl ? Math.max(1, Math.min(Number(audioDuration) || 1, 600)) : null;
        const expiresAt = isMedia && fSize > BIG_BYTES ? new Date(Date.now() + TTL_DAYS * 864e5) : null;

        if (!(await canAccess(user.id, roomId))) return socket.emit('error', { message: 'Нет доступа к комнате' });
        if (!clean && !img && !fUrl && !aUrl) return socket.emit('error', { message: 'Пустое сообщение' });

        const stored = clean || (img ? '📷 Фото' : aUrl ? '🎤 Голосовое сообщение' : `📎 ${fName}`);
        const [r] = await pool.execute(
          `INSERT INTO messages (room_id, user_id, username, text, image_url, image_full_url,
            file_url, file_name, file_size, file_mime, audio_url, audio_duration, expires_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [roomId, user.id, user.username, stored, img, full, fUrl, fName, fSize, fMime, aUrl, aDur, expiresAt]
        );
        const createdAt = new Date().toISOString();
        io.to(roomId).emit('message', {
          id: r.insertId, roomId, userId: user.id, username: user.username,
          text: stored, imageUrl: img, imageFullUrl: full,
          fileUrl: fUrl, fileName: fName, fileSize: fSize, fileMime: fMime,
          audioUrl: aUrl, audioDuration: aDur,
          pinned: 0, pinnedAt: null, deleted: 0, editedAt: null, createdAt,
          expiresAt: expiresAt ? expiresAt.toISOString() : null, keepFile: 0, fileExpired: 0,
          clientId: clientId || null,
        });
        const notifyPayload = {
          messageId: r.insertId, roomId, type: isDm(roomId) ? 'dm' : 'room',
          fromId: user.id, from: user.username, text: stored, createdAt,
        };
        if (isDm(roomId)) {
          const recipient = dmParts(roomId).find((x) => x !== Number(user.id));
          if (recipient) io.to('user:' + recipient).emit('notify', notifyPayload);
        } else io.to(roomId).emit('notify', notifyPayload);
      } catch (err) {
        console.error('sendMessage error:', err);
        socket.emit('error', { message: 'Не удалось сохранить сообщение' });
      }
    });

    socket.on('keepFile', async ({ id, keep } = {}) => {
      try {
        const [rows] = await pool.execute('SELECT room_id, user_id, file_size, file_url FROM messages WHERE id=?', [id]);
        if (!rows.length || !rows[0].file_url) return;
        const isSender = Number(rows[0].user_id) === user.id;
        const isAdm = String(user.email || '').toLowerCase() === ADMIN_EMAIL;
        if (!isSender && !isAdm) return socket.emit('error', { message: 'Сохранить навсегда может отправитель или администратор' });
        const on = keep ? 1 : 0;
        const exp = !on && Number(rows[0].file_size) > BIG_BYTES && String(rows[0].file_url).startsWith('/uploads/media/')
          ? new Date(Date.now() + TTL_DAYS * 864e5) : null;
        await pool.execute('UPDATE messages SET keep_file=?, expires_at=? WHERE id=?', [on, exp, id]);
        io.to(rows[0].room_id).emit('fileKept', { id: Number(id), roomId: rows[0].room_id, keep: on, expiresAt: exp ? exp.toISOString() : null });
      } catch (e) { console.error('keepFile error:', e); }
    });

    socket.on('editMessage', async ({ id, text } = {}) => {
      try {
        const clean = String(text || '').slice(0, 4000).trim();
        if (!clean) return;
        const [rows] = await pool.execute('SELECT room_id, user_id, deleted FROM messages WHERE id=?', [id]);
        if (!rows.length || Number(rows[0].user_id) !== user.id || rows[0].deleted) return;
        if (!(await canAccess(user.id, rows[0].room_id))) return;
        await pool.execute('UPDATE messages SET text=?, edited_at=NOW() WHERE id=?', [clean, id]);
        io.to(rows[0].room_id).emit('messageEdited', { id, roomId: rows[0].room_id, text: clean, editedAt: new Date().toISOString() });
      } catch (e) { console.error('editMessage error:', e); }
    });

    socket.on('deleteMessage', async ({ id } = {}) => {
      try {
        const [rows] = await pool.execute('SELECT room_id, user_id FROM messages WHERE id=?', [id]);
        if (!rows.length || Number(rows[0].user_id) !== user.id) return;
        await pool.execute('UPDATE messages SET deleted=1, pinned=0, pinned_at=NULL WHERE id=?', [id]);
        io.to(rows[0].room_id).emit('messageDeleted', { id, roomId: rows[0].room_id, fileExpired: 0 });
      } catch (e) { console.error('deleteMessage error:', e); }
    });

    socket.on('restoreMessage', async ({ id } = {}) => {
      try {
        const [rows] = await pool.execute(`SELECT ${MSG_COLS} FROM messages WHERE id=?`, [id]);
        if (!rows.length || Number(rows[0].userId) !== user.id) return;
        await pool.execute('UPDATE messages SET deleted=0 WHERE id=?', [id]);
        io.to(rows[0].roomId).emit('messageRestored', { ...rows[0], deleted: 0 });
      } catch (e) { console.error('restoreMessage error:', e); }
    });

    socket.on('pinMessage', async ({ id, pinned } = {}) => {
      try {
        const [rows] = await pool.execute('SELECT room_id, deleted FROM messages WHERE id=?', [id]);
        if (!rows.length || rows[0].deleted) return;
        const roomId = rows[0].room_id;
        if (!(await canAccess(user.id, roomId))) return;
        const allowed = isDm(roomId) || String(user.email || '').toLowerCase() === ADMIN_EMAIL;
        if (!allowed) return socket.emit('error', { message: 'Закреплять в комнатах может только администратор' });
        const on = pinned ? 1 : 0;
        await pool.execute('UPDATE messages SET pinned=?, pinned_at=? WHERE id=?', [on, on ? new Date() : null, id]);
        const [full] = await pool.execute(`SELECT ${MSG_COLS} FROM messages WHERE id=?`, [id]);
        io.to(roomId).emit('messagePinned', { id: Number(id), roomId, pinned: on, pinnedBy: user.username, message: full[0] || null });
      } catch (e) { console.error('pinMessage error:', e); }
    });

    socket.on('disconnect', () => {
      if (socket.data.isWeb) {
        const n = (online.get(user.id) || 1) - 1;
        if (n <= 0) online.delete(user.id); else online.set(user.id, n);
        broadcastPresence();
      }
    });
  });

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, () => console.log(`> Chat service on http://localhost:${PORT}`));
});