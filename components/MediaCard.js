import { useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ChatService } from '../lib/chat-service';
import VoicePlayer from './VoicePlayer';

const fmt = (n) => {
  const v = Number(n) || 0;
  if (v > 1073741824) return `${(v / 1073741824).toFixed(2)} ГБ`;
  if (v > 1048576) return `${(v / 1048576).toFixed(1)} МБ`;
  if (v > 1024) return `${Math.round(v / 1024)} КБ`;
  return `${v} Б`;
};
const daysLeft = (iso) => {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 864e5));
};

export default function MediaCard({ url, name, size, mime, expiresAt, keepFile, expired, mine, canKeep, onKeep, notify }) {
  const [busy, setBusy] = useState('');
  const isVideo = /^video\//i.test(mime || '') || /\.(mp4|webm|mov|mkv|avi|m4v|3gp)$/i.test(name || '');
  const left = daysLeft(expiresAt);
  const abs = useMemo(() => (/^https?:/i.test(url) ? url : (typeof window !== 'undefined' ? window.location.origin + url : url)), [url]);

  const save = async () => {
    if (busy) return;
    if (!Capacitor.isNativePlatform()) {
      const a = document.createElement('a');
      a.href = abs; a.download = name || 'media';
      document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    setBusy('save');
    try {
      const r = await ChatService.saveFile({ url: abs, name: name || 'media', mime: mime || 'application/octet-stream' });
      notify?.('Сохранено: ' + ((r && r.path) || 'Download/Chat T2020'));
    } catch (e) {
      notify?.('Не удалось сохранить: ' + String((e && e.message) || e), 'err');
    } finally { setBusy(''); }
  };

  if (expired) {
    return (
      <div className="mc expired">
        <span className="mc-ico">🗑</span>
        <span className="mc-body">
          <span className="mc-name">{name || 'Файл'}</span>
          <span className="mc-meta">файл удалён · хранился 7 дней</span>
        </span>
        <style jsx>{`
          .mc{display:flex;align-items:center;gap:11px;margin-top:8px;padding:10px 12px;border-radius:14px;max-width:360px;
            background:var(--surface2);border:1px dashed var(--line2);opacity:.8}
          .mc-ico{width:42px;height:42px;flex:0 0 auto;border-radius:12px;display:grid;place-items:center;font-size:19px;
            background:var(--surface);border:1px solid var(--line2)}
          .mc-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
          .mc-name{font-size:13.4px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
          .mc-meta{font-size:10.8px;font-weight:800;letter-spacing:.6px;color:var(--rose)}
        `}</style>
      </div>
    );
  }

  return (
    <div className={`mc${mine ? ' mine' : ''}`}>
      <div className="mc-head">
        <span className="mc-ico">{isVideo ? '🎬' : '🎵'}</span>
        <span className="mc-body">
          <span className="mc-name" title={name}>{name || 'media'}</span>
          <span className="mc-meta">
            {fmt(size)}
            {keepFile ? ' · сохранён навсегда' : left !== null ? ` · осталось ${left} дн.` : ''}
          </span>
        </span>
        <span className="mc-actions">
          {canKeep ? (
            <button className={`mc-btn${keepFile ? ' on' : ''}`} title={keepFile ? 'Вернуть автоудаление' : 'Сохранить навсегда'}
              onClick={() => onKeep && onKeep(!keepFile)} disabled={!!busy}>📌</button>
          ) : null}
          <button className="mc-btn" onClick={save} disabled={!!busy} title="Скачать">{busy === 'save' ? '…' : '⬇'}</button>
        </span>
      </div>

      {isVideo ? (
        <video className="mc-video" src={abs} controls preload="metadata" playsInline />
      ) : (
        <VoicePlayer src={abs} duration={0} mine={mine} />
      )}

      <style jsx>{`
        .mc{margin-top:8px;max-width:360px;border-radius:14px;overflow:hidden;
          background:var(--surface2);border:1px solid var(--line)}
        .mc.mine{background:rgba(0,0,0,.22);border-color:rgba(255,255,255,.22)}
        .mc-head{display:flex;align-items:center;gap:10px;padding:9px 11px}
        .mc-ico{width:38px;height:38px;flex:0 0 auto;border-radius:11px;display:grid;place-items:center;font-size:17px;
          background:linear-gradient(135deg,rgba(99,102,241,.28),rgba(34,211,238,.18));border:1px solid var(--line2)}
        .mc-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
        .mc-name{font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .mc-meta{font-size:10.5px;font-weight:800;letter-spacing:.5px;color:var(--cyan)}
        .mc.mine .mc-meta{color:#bff4ff}
        .mc-actions{display:flex;gap:5px;flex:0 0 auto}
        .mc-btn{width:32px;height:32px;border-radius:10px;display:grid;place-items:center;font-size:13px;
          background:var(--surface);border:1px solid var(--line2);color:inherit}
        .mc-btn.on{color:var(--amber);border-color:rgba(251,191,36,.5)}
        .mc-btn:disabled{opacity:.5}
        .mc-video{display:block;width:100%;max-height:300px;background:#000;border-top:1px solid var(--line)}
      `}</style>
    </div>
  );
}