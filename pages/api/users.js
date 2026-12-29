import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });

  try {
    const [rows] = await pool.execute(
      "SELECT id, username FROM users WHERE username <> 'system' ORDER BY username ASC"
    );
    const online = global.__onlineUsers ? [...global.__onlineUsers.keys()].map(Number) : [];
    res.status(200).json({
      users: rows.map((u) => ({ id: Number(u.id), username: u.username, online: online.includes(Number(u.id)) })),
      me: Number(decoded.userId),
    });
  } catch (e) {
    console.error('users error:', e);
    res.status(500).json({ error: 'db error' });
  }
}