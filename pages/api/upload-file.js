import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { verifyToken } from '../../lib/auth';

export const config = { api: { bodyParser: false } };

const MAX = 100 * 1024 * 1024;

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
  if (declared > MAX) return res.status(413).json({ error: 'Файл больше 25 МБ' });

  let original = 'file.bin';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || 'file.bin')); } catch (e) {}
  original = original.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'file.bin';
  const mime = String(req.headers['x-file-type'] || 'application/octet-stream').slice(0, 120);

  try {
    const buf = await readBody(req);
    if (!buf.length) return res.status(400).json({ error: 'Пустой файл' });

    const rawExt = (original.split('.').pop() || '').toLowerCase();
    const ext = /^[a-z0-9]{1,8}$/.test(rawExt) && original.includes('.') ? rawExt : 'bin';

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
    const dir = path.join(process.cwd(), 'uploads', 'files', ym);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, name), buf);

    res.status(200).json({
      url: `/uploads/files/${ym}/${name}`,
      name: original,
      size: buf.length,
      mime,
    });
  } catch (e) {
    if (e && e.code === 'TOO_LARGE') return res.status(413).json({ error: 'Файл больше 25 МБ' });
    console.error('upload-file error:', e);
    res.status(500).json({ error: 'Не удалось сохранить файл на сервере' });
  }
}