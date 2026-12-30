import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { verifyToken } from '../../lib/auth';

export const config = { api: { bodyParser: false } };

const MAX = 20 * 1024 * 1024;

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpeg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: '.png', mime: 'image/png' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: '.webp', mime: 'image/webp' };
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > MAX) {
        done = true;
        reject(Object.assign(new Error('too large'), { code: 'TOO_LARGE' }));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
    req.on('aborted', () => { if (!done) { done = true; reject(new Error('aborted')); } });
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  if (!verifyToken(h.substring(7))) return res.status(401).json({ error: 'Невалидный токен' });

  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX) return res.status(413).json({ error: 'Файл больше 8 МБ' });

  try {
    const buf = await readBody(req);
    if (!buf.length) return res.status(400).json({ error: 'Пустой файл' });

    const kind = sniff(buf);
    if (!kind) return res.status(415).json({ error: 'Поддерживаются только JPEG, PNG и WebP' });

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const name = crypto.randomBytes(16).toString('hex') + kind.ext;
    const dir = path.join(process.cwd(), 'uploads', ym);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, name), buf);

    res.status(200).json({ url: `/uploads/${ym}/${name}`, bytes: buf.length, mime: kind.mime });
  } catch (e) {
    if (e && e.code === 'TOO_LARGE') return res.status(413).json({ error: 'Файл больше 8 МБ' });
    console.error('upload error:', e);
    res.status(500).json({ error: 'Не удалось сохранить файл на сервере' });
  }
}