import pool from '../../lib/db';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const expected = process.env.NOTIFY_SERVICE_TOKEN;
  const token = req.headers['x-service-token'];
  if (!expected || token !== expected) return res.status(401).json({ error: 'Неверный сервисный токен' });

  const { text, roomId = 'alerts', username = 'Фотоархив' } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Поле text обязательно' });

  try {
    const [users] = await pool.execute('SELECT id FROM users WHERE username = ?', ['system']);
    if (!users.length) return res.status(500).json({ error: 'Нет пользователя system — выполни scripts/notify-setup.sql' });
    const systemId = users[0].id;
    const safeText = String(text).slice(0, 4000);
    const safeRoom = String(roomId).slice(0, 64) || 'alerts';
    const safeName = String(username).slice(0, 64) || 'Оповещение';

    const [result] = await pool.execute(
      'INSERT INTO messages (room_id, user_id, username, text) VALUES (?,?,?,?)',
      [safeRoom, systemId, safeName, safeText]
    );
    const createdAt = new Date().toISOString();
    const message = { id: result.insertId, roomId: safeRoom, userId: systemId, username: safeName, text: safeText, createdAt };

    if (global.__io) {
      global.__io.emit('message', message);
      global.__io.emit('notify', {
        messageId: result.insertId, roomId: safeRoom, type: 'room',
        fromId: systemId, from: safeName, text: safeText, createdAt,
      });
    }
    res.status(200).json({ ok: true, id: result.insertId });
  } catch (e) {
    console.error('notify error:', e);
    res.status(500).json({ error: 'Ошибка базы данных' });
  }
}