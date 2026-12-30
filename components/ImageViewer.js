import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

export default function ImageViewer({ src, onClose, notify }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [status, setStatus] = useState('load');
  const [saving, setSaving] = useState(false);
  const boxRef = useRef(null);
  const g = useRef({ dist: 0, scale: 1, x: 0, y: 0, px: 0, py: 0, lastTap: 0, moved: false, drag: false });

  const apply = useCallback((s, x, y) => {
    const ns = clamp(s, 1, 6);
    const el = boxRef.current;
    let nx = x, ny = y;
    if (ns === 1) { nx = 0; ny = 0; }
    else if (el) {
      const r = el.getBoundingClientRect();
      const mx = (r.width * (ns - 1)) / 2;
      const my = (r.height * (ns - 1)) / 2;
      nx = clamp(x, -mx, mx);
      ny = clamp(y, -my, my);
    }
    setScale(ns);
    setPos({ x: nx, y: ny });
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onTouchStart = (e) => {
    const t = e.touches;
    if (t.length === 2) {
      g.current.dist = distance(t);
      g.current.scale = scale;
      g.current.x = pos.x; g.current.y = pos.y;
      g.current.moved = true;
    } else if (t.length === 1) {
      g.current.px = t[0].clientX; g.current.py = t[0].clientY;
      g.current.x = pos.x; g.current.y = pos.y;
      g.current.moved = false;
      const now = Date.now();
      if (now - g.current.lastTap < 300) { apply(scale > 1 ? 1 : 2.5, 0, 0); g.current.lastTap = 0; }
      else g.current.lastTap = now;
    }
  };

  const onTouchMove = (e) => {
    const t = e.touches;
    if (t.length === 2 && g.current.dist > 0) {
      apply(g.current.scale * (distance(t) / g.current.dist), g.current.x, g.current.y);
    } else if (t.length === 1 && scale > 1) {
      const dx = t[0].clientX - g.current.px;
      const dy = t[0].clientY - g.current.py;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) g.current.moved = true;
      apply(scale, g.current.x + dx, g.current.y + dy);
    }
  };

  const onTouchEnd = (e) => { if (e.touches.length === 0 && scale <= 1) apply(1, 0, 0); };

  const onWheel = (e) => { apply(scale * (e.deltaY < 0 ? 1.15 : 0.87), pos.x, pos.y); };

  const onMouseDown = (e) => {
    if (scale <= 1) return;
    g.current.drag = true; g.current.px = e.clientX; g.current.py = e.clientY;
    g.current.x = pos.x; g.current.y = pos.y;
  };
  const onMouseMove = (e) => {
    if (!g.current.drag) return;
    apply(scale, g.current.x + (e.clientX - g.current.px), g.current.y + (e.clientY - g.current.py));
  };
  const onMouseUp = () => { g.current.drag = false; };

  const download = async () => {
    const abs = /^https?:/i.test(src) ? src : window.location.origin + src;
    if (Capacitor.isNativePlatform()) {
      setSaving(true);
      try {
        const r = await ChatService.saveImage({ url: abs });
        notify('Сохранено в галерею: ' + ((r && r.path) || 'Pictures/Chat T2020'));
      } catch (e) {
        notify('Не удалось сохранить: ' + String((e && e.message) || e), 'err');
      } finally { setSaving(false); }
      return;
    }
    const a = document.createElement('a');
    a.href = abs;
    a.download = src.split('/').pop() || 'photo.jpg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify('Файл сохранён');
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="viewer" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bar">
        <button onClick={() => apply(scale - 0.5, pos.x, pos.y)} title="Уменьшить">−</button>
        <span className="pct">{Math.round(scale * 100)}%</span>
        <button onClick={() => apply(scale + 0.5, pos.x, pos.y)} title="Увеличить">＋</button>
        <button onClick={() => apply(1, 0, 0)} title="Сбросить">⟲</button>
        <button className="dl" onClick={download} disabled={saving}>{saving ? '…' : '⬇ Скачать'}</button>
        <button onClick={onClose} title="Закрыть">✕</button>
      </div>

      <div className="stage" ref={boxRef}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
        onWheel={onWheel} onMouseDown={onMouseDown} onMouseMove={onMouseMove}
        onMouseUp={onMouseUp} onMouseLeave={onMouseUp}>
        {status === 'err' ? (
          <div className="err">Не удалось загрузить изображение</div>
        ) : (
          <img src={src} alt="" draggable={false}
            onLoad={() => setStatus('ok')} onError={() => setStatus('err')}
            style={{
              transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${scale})`,
              opacity: status === 'ok' ? 1 : 0,
              cursor: scale > 1 ? 'grab' : 'zoom-in',
            }} />
        )}
        {status === 'load' ? <div className="spin" /> : null}
      </div>

      <div className="hint">Двойной тап — увеличить · два пальца — зум · перетаскивание — двигать</div>

      <style jsx>{`
        .viewer{position:fixed;inset:0;z-index:1100;background:rgba(4,6,20,.94);backdrop-filter:blur(10px);
          display:flex;flex-direction:column;animation:fade .18s ease}
        @keyframes fade{from{opacity:0}to{opacity:1}}
        .bar{display:flex;align-items:center;gap:8px;padding:calc(10px + env(safe-area-inset-top)) 12px 10px;
          flex:0 0 auto;flex-wrap:wrap;justify-content:center}
        .bar button{min-width:42px;height:42px;padding:0 12px;border-radius:12px;font-size:16px;font-weight:700;
          color:#eaeeff;background:rgba(255,255,255,.08);border:1px solid rgba(140,160,255,.3);transition:.15s}
        .bar button:hover:not(:disabled){background:rgba(99,102,241,.4)}
        .bar button:disabled{opacity:.5}
        .bar .dl{background:linear-gradient(135deg,#6366f1,#22d3ee);border-color:transparent;color:#fff;font-size:14px}
        .pct{min-width:56px;text-align:center;color:#a8b2e0;font-size:13px;font-weight:700}
        .stage{flex:1;min-height:0;display:grid;place-items:center;overflow:hidden;touch-action:none;
          overscroll-behavior:contain;position:relative;padding:8px}
        .stage img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px;
          transition:opacity .2s ease;will-change:transform;user-select:none;-webkit-user-drag:none}
        .spin{position:absolute;width:38px;height:38px;border-radius:50%;border:3px solid rgba(140,160,255,.3);
          border-top-color:#22d3ee;animation:rot .8s linear infinite}
        @keyframes rot{to{transform:rotate(360deg)}}
        .err{color:#fb7185;font-size:15px}
        .hint{flex:0 0 auto;text-align:center;color:#6f7ab0;font-size:11.5px;
          padding:8px 14px calc(12px + env(safe-area-inset-bottom))}
      `}</style>
    </div>,
    document.body
  );
}