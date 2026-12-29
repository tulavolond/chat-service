import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';
import pool from '../../lib/db';
import { verifyToken } from '../../lib/auth';

function isPrivateIp(ip) {
  const v = net.isIP(ip);
  if (v === 4) {
    const p = ip.split('.').map(Number);
    return (
      p[0] === 0 || p[0] === 10 || p[0] === 127 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      p[0] >= 224
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::1' || s === '::') return true;
    if (s.startsWith('::ffff:')) return isPrivateIp(s.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

async function assertPublic(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('blocked host');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('blocked ip');
    return;
  }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length) throw new Error('dns empty');
  for (const a of addrs) if (isPrivateIp(a.address)) throw new Error('blocked ip');
}

async function safeGet(url, depth = 0) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('bad scheme');
  await assertPublic(u.hostname);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  let r;
  try {
    r = await fetch(u.toString(), {
      redirect: 'manual',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; T2020Chat/1.0)', Accept: 'text/html' },
    });
  } finally {
    clearTimeout(timer);
  }
  if ([301, 302, 303, 307, 308].includes(r.status)) {
    const loc = r.headers.get('location');
    if (!loc || depth >= 3) throw new Error('redirect limit');
    return safeGet(new URL(loc, u).toString(), depth + 1);
  }
  if (!r.ok) throw new Error('http ' + r.status);
  const ct = r.headers.get('content-type') || '';
  if (!/text\/html|application\/xhtml/i.test(ct)) throw new Error('not html');

  const reader = r.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    size += value.length;
    if (size > 400000) { try { reader.cancel(); } catch (e) {} break; }
  }
  return { html: Buffer.concat(chunks).toString('utf8'), finalUrl: u.toString() };
}

function entities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, d) => String.fromCharCode(parseInt(d, 16)))
    .trim();
}

function meta(html, key) {
  const a = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${key}["'][^>]*content\\s*=\\s*["']([^"']*)["']`, 'i').exec(html);
  if (a) return entities(a[1]);
  const b = new RegExp(`<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name)\\s*=\\s*["']${key}["']`, 'i').exec(html);
  return b ? entities(b[1]) : '';
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Токен не предоставлен' });
  if (!verifyToken(h.substring(7))) return res.status(401).json({ error: 'Невалидный токен' });

  const raw = String(req.query.url || '').trim();
  if (!/^https?:\/\//i.test(raw)) return res.status(400).json({ ok: false, error: 'bad url' });
  const hash = crypto.createHash('md5').update(raw).digest('hex');

  try {
    const [cached] = await pool.execute('SELECT * FROM link_previews WHERE url_hash=?', [hash]);
    if (cached.length) {
      const c = cached[0];
      const age = Date.now() - new Date(c.fetched_at).getTime();
      const ttl = c.ok ? 7 * 864e5 : 864e5;
      if (age < ttl) {
        return res.status(200).json({
          ok: !!c.ok, title: c.title, description: c.description,
          image: c.image, siteName: c.site_name, url: c.url,
        });
      }
    }

    let data = { ok: 0, title: null, description: null, image: null, site_name: null, url: raw };
    try {
      const { html, finalUrl } = await safeGet(raw);
      const title = meta(html, 'og:title') || meta(html, 'twitter:title') ||
        entities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [, ''])[1]);
      const description = meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');
      let image = meta(html, 'og:image') || meta(html, 'og:image:url') || meta(html, 'twitter:image');
      if (image) { try { image = new URL(image, finalUrl).toString(); } catch (e) { image = null; } }
      const siteName = meta(html, 'og:site_name') || new URL(finalUrl).hostname.replace(/^www\./, '');
      data = {
        ok: title ? 1 : 0,
        title: (title || '').slice(0, 300) || null,
        description: (description || '').slice(0, 600) || null,
        image: (image || '').slice(0, 1000) || null,
        site_name: (siteName || '').slice(0, 120) || null,
        url: finalUrl.slice(0, 1000),
      };
    } catch (e) {
      data.ok = 0;
    }

    await pool.execute(
      `INSERT INTO link_previews (url_hash, url, title, description, image, site_name, ok, fetched_at)
       VALUES (?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE url=VALUES(url), title=VALUES(title), description=VALUES(description),
         image=VALUES(image), site_name=VALUES(site_name), ok=VALUES(ok), fetched_at=NOW()`,
      [hash, raw, data.title, data.description, data.image, data.site_name, data.ok]
    );

    res.status(200).json({
      ok: !!data.ok, title: data.title, description: data.description,
      image: data.image, siteName: data.site_name, url: data.url,
    });
  } catch (e) {
    console.error('link-preview error:', e);
    res.status(200).json({ ok: false });
  }
}