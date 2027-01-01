import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ChatService } from '../lib/chat-service';

const fmt = (n) => {
  const v = Number(n) || 0;
  if (v > 1048576) return `${(v / 1048576).toFixed(1)} МБ`;
  if (v > 1024) return `${Math.round(v / 1024)} КБ`;
  return `${v} Б`;
};

const ICONS = [
  [/\.apk$/i, '🤖', 'APK'],
  [/\.(doc|docx|rtf|odt)$/i, '📄', 'DOC'],
  [/\.(xls|xlsx|csv|ods)$/i, '📊', 'XLS'],
  [/\.(ppt|pptx|odp)$/i, '📽', 'PPT'],
  [/\.pdf$/i, '📕', 'PDF'],
  [/\.(zip|rar|7z|tar|gz)$/i, '🗜', 'ZIP'],
  [/\.(mp3|wav|ogg|m4a|flac)$/i, '🎵', 'AUDIO'],
  [/\.(mp4|mkv|avi|mov|webm)$/i, '🎬', 'VIDEO'],
  [/\.(txt|md|log)$/i, '📝', 'TXT'],
  [/\.(js|ts|jsx|tsx|json|html|htm|css|py|java|sql|sh|xml|yml|yaml)$/i, '⌨️', 'CODE'],
];

export default function FileCard({ url, name, size, mime, notify }) {
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const safeName = String(name || 'file.bin');
  const hit = ICONS.find(([re]) => re.test(safeName));
  const icon = hit ? hit[1] : '📎';
  const tag = hit ? hit[2] : (safeName.split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
  const isApk = /\.apk$/i.test(safeName);
  const native = Capacitor.isNativePlatform();
  const abs = /^https?:/i.test(url) ? url : (typeof window !== 'undefined' ? window.location.origin + url : url);

  const save = async () => {
    if (busy) return;
    if (!native) {
      const a = document.createElement('a');
      a.href = abs; a.download = safeName;
      document.body.appendChild(a); a.click(); a.remove();
      setDone('Файл сохранён');
      setTimeout(() => setDone(''), 4000);
      return;
    }
    setBusy('save');
    try {
      const r = await ChatService.saveFile({ url: abs, name: safeName, mime: mime || 'application/octet-stream' });
      const where = (r && r.path) || 'Download/Chat T2020';
      setDone('Сохранено');
      notify?.('Файл сохранён: ' + where);
      setTimeout(() => setDone(''), 5000);
    } catch (e) {
      notify?.('Не удалось сохранить: ' + String((e && e.message) || e), 'err');
    } finally { setBusy(''); }
  };

  const install = async () => {
    if (busy) return;
    setBusy('install');
    try {
      await ChatService.installApk({ url: abs, name: safeName });
      notify?.('Открыт установщик — подтвердите установку');
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/need_permission/i.test(msg)) notify?.('Разрешите установку из этого источника и нажмите «Установить» снова', 'err');
      else notify?.('Не удалось установить: ' + msg, 'err');
    } finally { setBusy(''); }
  };

  return (
    <div className="fc">
      <span className="fc-ico" aria-hidden="true">{icon}</span>
      <span className="fc-body">
        <span className="fc-name" title={safeName}>{safeName}</span>
        <span className="fc-meta">{tag} · {fmt(size)}{done ? ` · ${done}` : ''}</span>
      </span>
      <span className="fc-actions">
        <button className="fc-btn" onClick={save} disabled={!!busy} title="Скачать">
          {busy === 'save' ? '…' : '⬇'}
        </button>
        {isApk && native ? (
          <button className="fc-btn install" onClick={install} disabled={!!busy} title="Установить приложение">
            {busy === 'install' ? '…' : '⚙'}
          </button>
        ) : null}
      </span>
      <style jsx>{`
        .fc{display:flex;align-items:center;gap:11px;margin-top:8px;padding:10px 12px;border-radius:14px;
          background:var(--surface2);border:1px solid var(--line);max-width:360px;transition:.18s}
        .fc:hover{border-color:var(--cyan);box-shadow:0 10px 24px rgba(2,4,18,.25)}
        .fc-ico{width:42px;height:42px;flex:0 0 auto;border-radius:12px;display:grid;place-items:center;font-size:20px;
          background:linear-gradient(135deg,rgba(99,102,241,.28),rgba(34,211,238,.18));border:1px solid var(--line2)}
        .fc-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
        .fc-name{font-size:13.4px;font-weight:700;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .fc-meta{font-size:10.8px;font-weight:800;letter-spacing:.6px;color:var(--cyan)}
        .fc-actions{display:flex;gap:6px;flex:0 0 auto}
        .fc-btn{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;font-size:14px;
          background:var(--surface);border:1px solid var(--line2);color:inherit;transition:.15s}
        .fc-btn:hover:not(:disabled){border-color:var(--cyan);transform:translateY(-1px)}
        .fc-btn:disabled{opacity:.5}
        .fc-btn.install{color:#fff;border-color:transparent;background:linear-gradient(135deg,var(--grass),var(--cyan))}
      `}</style>
    </div>
  );
}