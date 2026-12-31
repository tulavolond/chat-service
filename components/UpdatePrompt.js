import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');
const mb = (n) => (n > 0 ? `${(n / 1048576).toFixed(1)} МБ` : '—');

export default function UpdatePrompt({ notify }) {
  const [stage, setStage] = useState('hidden');
  const [info, setInfo] = useState(null);
  const [pct, setPct] = useState(0);
  const [size, setSize] = useState({ loaded: 0, total: 0 });
  const [err, setErr] = useState('');
  const subRef = useRef(null);
  const busyRef = useRef(false);

  const dropSub = useCallback(async () => {
    try { if (subRef.current) await subRef.current.remove(); } catch (e) {}
    subRef.current = null;
  }, []);

  const check = useCallback(async (manual) => {
    if (!Capacitor.isNativePlatform() || busyRef.current) return;
    try {
      const r = await ChatService.checkUpdateNow();
      if (!r) return;
      if (!r.updateAvailable) {
        if (manual) notify(`Установлена последняя версия (сборка ${r.localCode})`);
        return;
      }
      if (!manual && String(localStorage.getItem('skipUpdateCode') || '') === String(r.serverCode)) return;
      setInfo(r);
      setErr('');
      setPct(0);
      setSize({ loaded: 0, total: 0 });
      setStage('available');
    } catch (e) {
      if (manual) notify('Не удалось проверить обновление: ' + String((e && e.message) || e), 'err');
    }
  }, [notify]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const t = setTimeout(() => check(false), 1500);
    const onManual = () => check(true);
    const onVis = () => { if (document.visibilityState === 'visible' && !busyRef.current) check(false); };
    window.addEventListener('chat:check-update', onManual);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(t);
      window.removeEventListener('chat:check-update', onManual);
      document.removeEventListener('visibilitychange', onVis);
      dropSub();
    };
  }, [check, dropSub]);

  const startDownload = async () => {
    if (!info) return;
    busyRef.current = true;
    setStage('downloading');
    setPct(0);
    setErr('');
    await dropSub();
    try {
      subRef.current = await ChatService.addListener('updateProgress', (e) => {
        setPct(e && e.percent >= 0 ? e.percent : 0);
        setSize({ loaded: (e && e.loaded) || 0, total: (e && e.total) || 0 });
      });
    } catch (e) {}
    try {
      await ChatService.downloadUpdateNow({ apkUrl: info.apkUrl });
      setPct(100);
      setStage('ready');
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/cancel/i.test(msg)) { setStage('available'); setPct(0); }
      else { setErr(msg); setStage('error'); }
    } finally {
      busyRef.current = false;
      await dropSub();
    }
  };

  const install = async () => {
    try {
      await ChatService.installUpdate();
      setStage('installing');
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/need_permission/i.test(msg)) { setStage('permission'); return; }
      setErr(msg);
      setStage('error');
    }
  };

  const cancel = async () => {
    try { await ChatService.cancelUpdateDownload(); } catch (e) {}
  };

  const close = () => { if (!busyRef.current) { setStage('hidden'); setErr(''); } };

  const skipVersion = () => {
    if (info) localStorage.setItem('skipUpdateCode', String(info.serverCode));
    setStage('hidden');
  };

  if (stage === 'hidden' || !info || typeof document === 'undefined') return null;

  return createPortal(
    <div className="wrap" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="card">
        <div className={`ico${stage === 'downloading' ? ' spin' : ''}`}>⟳</div>
        <h3>
          {stage === 'available' && `Доступна версия ${info.versionName}`}
          {stage === 'downloading' && 'Скачиваем обновление'}
          {stage === 'ready' && 'Обновление скачано'}
          {stage === 'permission' && 'Нужно разрешение'}
          {stage === 'installing' && 'Установка запущена'}
          {stage === 'error' && 'Не получилось'}
        </h3>

        {stage === 'available' ? (
          <>
            <p className="notes">{info.notes || 'Установить обновление сейчас?'}</p>
            <p className="meta">Сборка на сервере {info.serverCode} · у вас {info.localCode}</p>
            <div className="row">
              <button className="primary" onClick={startDownload}>Скачать и обновить</button>
              <button onClick={close}>Позже</button>
            </div>
            <button className="skip" onClick={skipVersion}>Больше не спрашивать про эту версию</button>
          </>
        ) : null}

        {stage === 'downloading' ? (
          <>
            <div className="bar"><i style={{ width: `${pct}%` }} /></div>
            <p className="pctline"><b>{pct}%</b><span>{mb(size.loaded)} из {mb(size.total)}</span></p>
            <p className="notes">Не закрывайте приложение до конца загрузки.</p>
            <div className="row"><button onClick={cancel}>Отменить</button></div>
          </>
        ) : null}

        {stage === 'ready' ? (
          <>
            <p className="notes">Файл готов ({mb(size.total || size.loaded)}). Нажмите кнопку — откроется системный установщик.</p>
            <div className="row">
              <button className="primary" onClick={install}>Установить</button>
              <button onClick={close}>Позже</button>
            </div>
          </>
        ) : null}

        {stage === 'permission' ? (
          <>
            <p className="notes">
              Android требует разрешить установку из этого источника. Откройте настройки,
              включите «Разрешить установку неизвестных приложений» для Chat T2020 и вернитесь назад.
            </p>
            <div className="row">
              <button onClick={() => ChatService.openInstallSettings().catch(() => {})}>Открыть настройки</button>
              <button className="primary" onClick={install}>Я разрешил — установить</button>
            </div>
            <button className="skip" onClick={close}>Закрыть</button>
          </>
        ) : null}

        {stage === 'installing' ? (
          <>
            <p className="notes">Подтвердите установку в системном окне. Если оно не появилось — нажмите ещё раз.</p>
            <div className="row">
              <button className="primary" onClick={install}>Открыть установщик</button>
              <button onClick={close}>Готово</button>
            </div>
          </>
        ) : null}

        {stage === 'error' ? (
          <>
            <p className="notes err">{err}</p>
            <div className="row">
              <button className="primary" onClick={startDownload}>Повторить</button>
              <button onClick={close}>Закрыть</button>
            </div>
          </>
        ) : null}
      </div>

      <style jsx>{`
        .wrap{position:fixed;inset:0;z-index:1050;display:grid;place-items:center;padding:20px;
          background:rgba(4,6,20,.74);backdrop-filter:blur(8px);animation:f .18s ease}
        @keyframes f{from{opacity:0}to{opacity:1}}
        .card{width:min(430px,100%);border-radius:22px;padding:22px;text-align:center;
          background:var(--deep,#0d1130);border:1px solid rgba(140,160,255,.3);box-shadow:0 18px 50px rgba(2,4,18,.55)}
        .ico{width:56px;height:56px;margin:0 auto 12px;border-radius:18px;display:grid;place-items:center;font-size:26px;
          color:#fff;background:linear-gradient(135deg,#6366f1,#22d3ee);box-shadow:0 10px 26px rgba(59,90,240,.4)}
        .ico.spin{animation:rot 1.4s linear infinite}
        @keyframes rot{to{transform:rotate(360deg)}}
        h3{margin:0 0 8px;font-size:18px;color:var(--ink,#eaeeff)}
        .notes{margin:0 0 14px;font-size:13.5px;line-height:1.6;color:var(--ink2,#a8b2e0)}
        .notes.err{color:#fb7185}
        .meta{margin:-6px 0 16px;font-size:11.5px;color:var(--ink3,#6f7ab0)}
        .bar{height:10px;border-radius:99px;background:rgba(140,160,255,.16);overflow:hidden;
          border:1px solid rgba(140,160,255,.3);margin:6px 0 10px}
        .bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#6366f1,#22d3ee);
          box-shadow:0 0 14px rgba(34,211,238,.6);transition:width .2s ease}
        .pctline{display:flex;justify-content:space-between;margin:0 0 12px;font-size:13px;color:var(--ink2,#a8b2e0)}
        .pctline b{color:#22d3ee;font-size:15px}
        .row{display:flex;gap:9px}
        .row button{flex:1;padding:12px;border-radius:14px;font-weight:700;font-size:14px;
          background:var(--surface,#141a3d);color:var(--ink,#eaeeff);border:1px solid rgba(140,160,255,.3);transition:.15s}
        .row button:hover{border-color:#6366f1}
        .row .primary{color:#fff;border-color:transparent;background:linear-gradient(135deg,#6366f1,#e935c1)}
        .skip{margin-top:12px;font-size:11.5px;color:var(--ink3,#6f7ab0);background:none;border:0}
      `}</style>
    </div>,
    document.body
  );
}