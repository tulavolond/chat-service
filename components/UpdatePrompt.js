import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');

export default function UpdatePrompt({ notify }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let alive = true;
    const check = async () => {
      try {
        const r = await ChatService.checkUpdateNow();
        if (!alive || !r || !r.updateAvailable) return;
        if (String(localStorage.getItem('skipUpdateCode') || '') === String(r.serverCode)) return;
        setInfo(r);
      } catch (e) { /* старый APK без метода — молчим */ }
    };
    const t = setTimeout(check, 1500);
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearTimeout(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  if (!info || typeof document === 'undefined') return null;

  const start = async () => {
    setBusy(true);
    try {
      const d = await ChatService.downloadUpdate({ apkUrl: info.apkUrl });
      if (d && d.started === false) notify('Разрешите установку из этого источника и повторите', 'err');
      else { notify('Скачивание началось — нажмите на уведомление для установки'); setInfo(null); }
    } catch (e) {
      notify('Не удалось скачать: ' + String((e && e.message) || e), 'err');
    } finally { setBusy(false); }
  };

  return createPortal(
    <div className="wrap" onClick={(e) => { if (e.target === e.currentTarget) setInfo(null); }}>
      <div className="card">
        <div className="ico">⟳</div>
        <h3>Доступна версия {info.versionName}</h3>
        {info.notes ? <p className="notes">{info.notes}</p> : <p className="notes">Установить обновление сейчас?</p>}
        <div className="row">
          <button className="primary" onClick={start} disabled={busy}>{busy ? 'Скачиваем…' : 'Обновить'}</button>
          <button onClick={() => setInfo(null)} disabled={busy}>Позже</button>
        </div>
        <button className="skip" onClick={() => { localStorage.setItem('skipUpdateCode', String(info.serverCode)); setInfo(null); }}>
          Больше не спрашивать про эту версию
        </button>
      </div>
      <style jsx>{`
        .wrap{position:fixed;inset:0;z-index:1050;display:grid;place-items:center;padding:20px;
          background:rgba(4,6,20,.72);backdrop-filter:blur(8px);animation:f .18s ease}
        @keyframes f{from{opacity:0}to{opacity:1}}
        .card{width:min(420px,100%);border-radius:22px;padding:22px;text-align:center;
          background:var(--deep,#0d1130);border:1px solid rgba(140,160,255,.3);box-shadow:0 18px 50px rgba(2,4,18,.55)}
        .ico{width:56px;height:56px;margin:0 auto 12px;border-radius:18px;display:grid;place-items:center;font-size:26px;
          color:#fff;background:linear-gradient(135deg,#6366f1,#22d3ee);box-shadow:0 10px 26px rgba(59,90,240,.4)}
        h3{margin:0 0 8px;font-size:18px;color:var(--ink,#eaeeff)}
        .notes{margin:0 0 18px;font-size:13.5px;line-height:1.6;color:var(--ink2,#a8b2e0)}
        .row{display:flex;gap:9px}
        .row button{flex:1;padding:12px;border-radius:14px;font-weight:700;font-size:14px;
          background:var(--surface,#141a3d);color:var(--ink,#eaeeff);border:1px solid rgba(140,160,255,.3)}
        .row button:disabled{opacity:.55}
        .row .primary{color:#fff;border-color:transparent;background:linear-gradient(135deg,#6366f1,#e935c1)}
        .skip{margin-top:12px;font-size:11.5px;color:var(--ink3,#6f7ab0);background:none;border:0}
      `}</style>
    </div>,
    document.body
  );
}