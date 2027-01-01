import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { verifyToken } from '../../lib/auth';

export const config = { api: { bodyParser: false } };

const MAX = 500 * 1024 * 1024;
const BIG = 25 * 1024 * 1024;
const TTL_DAYS = 7;

const TYPES = {
  'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg',
  'audio/webm': '.webm', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/flac': '.flac',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'video/x-matroska': '.mkv', 'video/x-msvideo': '.avi', 'video/3gpp': '.3gp',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method Not Allowed' }); }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  if (!verifyToken(h.substring(7))) return res.status(401).json({ error: 'Невалидный токен' });

  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[mime];
  if (!ext) return res.status(415).json({ error: 'Поддерживаются только аудио и видео форматы' });

  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX) return res.status(413).json({ error: 'Файл больше 500 МБ' });

  let original = 'media' + ext;
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || original)); } catch (e) {}
  original = original.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || original;

  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const name = crypto.randomBytes(16).toString('hex') + ext;
  const dir = path.join(process.cwd(), 'uploads', 'media', ym);
  await fsp.mkdir(dir, { recursive: true });
  const abs = path.join(dir, name);

  let size = 0;
  let aborted = false;
  const ws = fs.createWriteStream(abs);

  const fail = (code, msg) => {
    aborted = true;
    try { ws.destroy(); } catch (e) {}
    try { req.destroy(); } catch (e) {}
    fsp.unlink(abs).catch(() => {});
    if (!res.headersSent) res.status(code).json({ error: msg });
  };

  req.on('data', (chunk) => {
    if (aborted) return;
    size += chunk.length;
    if (size > MAX) { fail(413, 'Файл больше 500 МБ'); return; }
    if (!ws.write(chunk)) req.pause();
  });
  ws.on('drain', () => { if (!aborted) req.resume(); });
  req.on('end', () => {
    if (aborted) return;
    ws.end();
  });
  req.on('error', () => fail(400, 'Загрузка оборвалась'));
  req.on('aborted', () => fail(400, 'Загрузка оборвалась'));
  ws.on('error', () => fail(500, 'Не удалось записать файл'));
  ws.on('finish', () => {
    if (aborted) return;
    if (size < 1024) { fail(400, 'Файл слишком маленький'); return; }
    const expiresAt = size > BIG ? new Date(Date.now() + TTL_DAYS * 864e5).toISOString() : null;
    res.status(200).json({
      url: `/uploads/media/${ym}/${name}`,
      name: original, size, mime, expiresAt,
    });
  });
}