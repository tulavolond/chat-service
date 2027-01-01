import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { verifyToken } from '../../lib/auth';

export const config = { api: { bodyParser: false } };

const MAX = 15 * 1024 * 1024;
const TYPES = {
  'audio/mp4': '.m4a', 'audio/aac': '.m4a', 'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg', 'audio/webm': '.webm', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > MAX) { done = true; reject(Object.assign(new Error('big'), { code: 'TOO_LARGE' })); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
    req.on('aborted', () => { if (!done) { done = true; reject(new Error('aborted')); } });
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method Not Allowed' }); }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  if (!verifyToken(h.substring(7))) return res.status(401).json({ error: 'Невалидный токен' });

  const raw = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[raw];
  if (!ext) return res.status(415).json({ error: 'Поддерживаются M4A, MP3, OGG, WEBM, WAV' });

  try {
    const buf = await readBody(req);
    if (buf.length < 512) return res.status(400).json({ error: 'Запись слишком короткая' });
    const duration = Math.max(1, Math.min(Number(req.headers['x-audio-duration']) || 1, 600));
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const name = crypto.randomBytes(16).toString('hex') + ext;
    const dir = path.join(process.cwd(), 'uploads', 'voice', ym);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, name), buf);
    res.status(200).json({ url: `/uploads/voice/${ym}/${name}`, duration, bytes: buf.length, mime: raw });
  } catch (e) {
    if (e && e.code === 'TOO_LARGE') return res.status(413).json({ error: 'Запись больше 15 МБ' });
    console.error('upload-voice error:', e);
    res.status(500).json({ error: 'Не удалось сохранить запись' });
  }
}