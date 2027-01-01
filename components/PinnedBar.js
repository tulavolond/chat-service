import { useEffect, useState } from 'react';

const preview = (m) => {
  if (!m) return '';
  if (m.deleted) return 'Сообщение удалено';
  if (m.audioUrl) return '🎤 Голосовое сообщение';
  if (m.imageUrl && (!m.text || m.text === '📷 Фото')) return '📷 Фото';
  if (m.fileUrl && (!m.text || m.text === `📎 ${m.fileName}`)) return `📎 ${m.fileName || 'Файл'}`;
  return m.text || '';
};

export default function PinnedBar({ items, onJump, onUnpin, canUnpin }) {
  const [i, setI] = useState(0);
  useEffect(() => { if (i >= items.length) setI(0); }, [items.length, i]);
  if (!items.length) return null;
  const m = items[Math.min(i, items.length - 1)];

  return (
    <div className="pin">
      <button className="pin-main" onClick={() => onJump(m)} title="Перейти к сообщению">
        <span className="pin-ico">📌</span>
        <span className="pin-body">
          <span className="pin-top">
            Закреплено · {m.username}
            {items.length > 1 ? <em>{i + 1}/{items.length}</em> : null}
          </span>
          <span className="pin-text">{preview(m)}</span>
        </span>
      </button>
      {items.length > 1 ? (
        <button className="pin-nav" onClick={() => setI((v) => (v + 1) % items.length)} title="Следующее закреплённое">⇄</button>
      ) : null}
      {canUnpin ? (
        <button className="pin-x" onClick={() => onUnpin(m)} title="Открепить">✕</button>
      ) : null}
      <style jsx>{`
        .pin{display:flex;align-items:center;gap:6px;flex:0 0 auto;margin:0;padding:8px 12px;
          background:linear-gradient(90deg,rgba(251,191,36,.14),rgba(99,102,241,.1));
          border-bottom:1px solid var(--line);backdrop-filter:blur(12px)}
        .pin-main{flex:1;min-width:0;display:flex;align-items:center;gap:10px;text-align:left}
        .pin-ico{width:30px;height:30px;flex:0 0 auto;border-radius:10px;display:grid;place-items:center;font-size:14px;
          background:linear-gradient(135deg,var(--amber),#fb923c);box-shadow:0 4px 14px rgba(251,191,36,.35)}
        .pin-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
        .pin-top{display:flex;align-items:center;gap:7px;font-size:10.5px;font-weight:800;letter-spacing:.6px;
          text-transform:uppercase;color:var(--amber)}
        .pin-top em{font-style:normal;color:var(--ink3);letter-spacing:0}
        .pin-text{font-size:13px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .pin-nav,.pin-x{width:32px;height:32px;flex:0 0 auto;border-radius:10px;font-size:13px;color:var(--ink2);
          background:var(--surface);border:1px solid var(--line)}
        .pin-nav:hover,.pin-x:hover{color:var(--ink);border-color:var(--indigo)}
        .pin-x:hover{color:var(--rose);border-color:var(--rose)}
      `}</style>
    </div>
  );
}