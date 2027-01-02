import pool from '../../lib/db';
import { dmRoomId } from '../../lib/access';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const expected = process.env.NOTIFY_SERVICE_TOKEN;
  const token = req.headers['x-service-token'];
  if (!expected || token !== expected) return res.status(401).json({ error: 'Неверный сервисный токен' });

  const body = req.body || {};
  const { text, roomId = 'alerts', username = 'Фотоархив' } = body;
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Поле text обязательно' });

  const safeText = String(text).slice(0, 4000);
  const safeName = String(username).slice(0, 64) || 'Оповещение';

  const wantPersonal = body.toUserId != null || body.to || body.toUsername || body.toEmail;

  try {
    const [sysRows] = await pool.execute('SELECT id FROM users WHERE username = ?', ['system']);
    if (!sysRows.length) {
      return res.status(500).json({ error: 'Нет пользователя system — выполни scripts/notify-setup.sql' });
    }
    const systemId = Number(sysRows[0].id);

    let target = null;
    if (wantPersonal) {
      const rawId = Number(body.toUserId);
      if (Number.isFinite(rawId) && rawId > 0) {
        const [r] = await pool.execute(
          "SELECT id, username FROM users WHERE id=? AND username<>'system'", [rawId]
        );
        target = r[0] || null;
      } else {
        const key = String(body.to || body.toUsername || body.toEmail || '').trim();
        if (key) {
          const [r] = await pool.execute(
            "SELECT id, username FROM users WHERE (username=? OR email=?) AND username<>'system' LIMIT 1",
            [key, key]
          );
          target = r[0] || null;
        }
      }
      if (!target) return res.status(404).json({ error: 'Получатель не найден' });
    }

    let finalRoom;
    if (target) {
      finalRoom = dmRoomId(systemId, Number(target.id));
      await pool.execute(
        'INSERT IGNORE INTO room_members (room_id, user_id) VALUES (?, ?), (?, ?)',
        [finalRoom, systemId, finalRoom, Number(target.id)]
      );
      if (global.__io) {
        for (const [, s] of global.__io.sockets.sockets) {
          const uid = Number(s.data && s.data.user && s.data.user.id);
          if (uid === systemId || uid === Number(target.id)) s.join(finalRoom);
        }
      }
    } else {
      finalRoom = String(roomId).slice(0, 64) || 'alerts';
    }

    const [result] = await pool.execute(
      'INSERT INTO messages (room_id, user_id, username, text) VALUES (?,?,?,?)',
      [finalRoom, systemId, safeName, safeText]
    );
    const createdAt = new Date().toISOString();
    const message = {
      id: result.insertId, roomId: finalRoom, userId: systemId,
      username: safeName, text: safeText, createdAt,
    };

    if (global.__io) {
      if (target) {
        global.__io.to(finalRoom).emit('message', message);
        global.__io.to('user:' + Number(target.id)).emit('notify', {
          messageId: result.insertId, roomId: finalRoom, type: 'dm',
          fromId: systemId, from: safeName, text: safeText, createdAt,
        });
      } else {
        global.__io.emit('message', message);
        global.__io.emit('notify', {
          messageId: result.insertId, roomId: finalRoom, type: 'room',
          fromId: systemId, from: safeName, text: safeText, createdAt,
        });
      }
    }

    res.status(200).json({
      ok: true,
      id: result.insertId,
      roomId: finalRoom,
      mode: target ? 'personal' : 'room',
      to: target ? { id: Number(target.id), username: target.username } : null,
    });
  } catch (e) {
    console.error('notify error:', e);
    res.status(500).json({ error: 'Ошибка базы данных' });
  }
}