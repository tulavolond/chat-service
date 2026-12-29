import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';

export const config = { api: { bodyParser: { sizeLimit: '12mb' } } };

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  const decoded = verifyToken(h.substring(7));
  if (!decoded) return res.status(401).json({ error: 'Невалидный токен' });

  try {
    const dataUrl = String((req.body && req.body.dataUrl) || '');
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
    if (!m) return res.status(400).json({ error: 'Ожидается изображение JPEG, PNG или WebP' });

    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return res.status(400).json({ error: 'Пустой файл' });
    if (buf.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'Файл больше 8 МБ' });

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const name = crypto.randomBytes(16).toString('hex') + EXT[m[1]];
    const dir = path.join(process.cwd(), 'public', 'uploads', ym);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), buf);

    res.status(200).json({ url: `/uploads/${ym}/${name}`, bytes: buf.length });
  } catch (e) {
    console.error('upload error:', e);
    res.status(500).json({ error: 'Не удалось сохранить файл' });
  }
}