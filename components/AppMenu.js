import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { ChatService } from '../lib/chat-service';

const hue = (s) => {
  let h = 0;
  for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) % 360;
  return h;
};

function Face({ name, live }) {
  const h = hue(name);
  return (
    <div className="t2-avatar" style={{ background: `linear-gradient(135deg,hsl(${h} 72% 52%),hsl(${(h + 58) % 360} 78% 44%))` }}>
      {String(name || '?').slice(0, 2).toUpperCase()}
      {live ? <i className="t2-live" /> : null}
    </div>
  );
}

function Switch({ on, onChange, label, hint }) {
  return (
    <button className="t2-set" onClick={() => onChange(!on)} role="switch" aria-checked={on}>
      <span className="t2-set-text">
        <b>{label}</b>
        {hint ? <em>{hint}</em> : null}
      </span>
      <span className={`t2-switch${on ? ' on' : ''}`}><i /></span>
    </button>
  );
}

function Slider({ label, value, min, max, step, suffix, onChange }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="t2-slide">
      <div className="t2-slide-top"><b>{label}</b><span>{value}{suffix}</span></div>
      <input type="range" min={min} max={max} step={step} value={value}
        style={{ '--pct': `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function Flag({ value }) {
  const ok = value === true;
  const unknown = value === 'unknown' || value === undefined || value === null;
  return (
    <span className={`flag ${unknown ? 'unk' : ok ? 'yes' : 'no'}`}>
      {unknown ? '—' : ok ? 'ДА' : 'НЕТ'}
    </span>
  );
}

export default function AppMenu({
  user, logout, connected, unread, roomsCount, onlineCount,
  theme, setTheme, sound, setSound, volume, setVolume,
  textSize, setTextSize, compact, setCompact, previews, setPreviews,
  onRefresh, onExport, onClearCache, onTestSound, onReset, onOpenInfo, notify,
}) {
  const [open, setOpen] = useState(false);
  const [diag, setDiag] = useState(null);
  const [diagErr, setDiagErr] = useState('');
  const [busy, setBusy] = useState('');
  const panelRef = useRef(null);
  const native = Capacitor.isNativePlatform();

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const readDiag = useCallback(async (silent) => {
    if (!native) { setDiagErr('Диагностика доступна только в Android-приложении'); return null; }
    try {
      const d = await ChatService.getDiagnostics();
      setDiag(d);
      setDiagErr('');
      return d;
    } catch (e) {
      setDiag(null);
      setDiagErr(String((e && e.message) || e));
      if (!silent) notify('Диагностика недоступна: обновите приложение', 'err');
      return null;
    }
  }, [native, notify]);

  const run = async (key, fn, okMsg) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      if (okMsg) notify(okMsg);
    } catch (e) {
      notify(String((e && e.message) || e), 'err');
    } finally {
      setBusy('');
    }
  };

  const repair = async () => {
    if (busy) return;
    setBusy('repair');
    try {
      const t = localStorage.getItem('token');
      if (!t) {
        notify('Нет активной сессии — выйдите и войдите в аккаунт заново', 'err');
        return;
      }
      await ChatService.start({ token: t });
      notify('Токен передан сервису — проверяем состояние');
      await new Promise((r) => setTimeout(r, 1400));
      const d = await readDiag(true);
      if (d && d.serviceRunning && d.socketConnected) notify('Уведомления работают ✅');
      else if (d && d.serviceRunning && !d.socketConnected) notify('Сервис запущен, ждём соединение с сервером');
    } catch (e) {
      notify(String((e && e.message) || e), 'err');
    } finally {
      setBusy('');
    }
  };

  const askUpdate = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent('chat:check-update'));
  };

  const health = diag
    ? (diag.serviceRunning && diag.socketConnected && diag.hasToken ? 'good'
      : diag.hasToken ? 'warn' : 'bad')
    : null;

  const overlay = open && typeof document !== 'undefined' ? createPortal(
    <>
      <div className="t2-menu-scrim" onClick={() => setOpen(false)} />
      <div className="t2-menu" role="dialog" aria-modal="true" aria-label="Меню приложения" ref={panelRef} tabIndex={-1}>
        <div className="t2-menu-grip" />
        <header className="t2-menu-head">
          <Face name={user.username} live={connected} />
          <div className="t2-menu-who">
            <b>{user.username}</b>
            <em>{user.email || `ID ${user.id}`}</em>
          </div>
          <button className="t2-iconbtn" onClick={() => setOpen(false)} title="Закрыть">✕</button>
        </header>

        <div className="t2-menu-body t2-scroll">
          <div className={`t2-status ${connected ? 'on' : 'off'}`}>
            <i className="t2-dot" />
            <span>{connected ? 'Соединение активно' : 'Нет соединения'}</span>
            <em>{onlineCount} в сети · {roomsCount} чатов{unread ? ` · ${unread} новых` : ''}</em>
          </div>

          <section className="t2-group">
            <div className="t2-group-title">Текущий чат</div>
            <button className="t2-menu-btn" onClick={() => { setOpen(false); onOpenInfo(); }}>ℹ️ Информация и медиа</button>
            <button className="t2-menu-btn" onClick={() => { onRefresh(); notify('Список чатов обновлён'); }}>↻ Обновить чаты</button>
            <button className="t2-menu-btn" onClick={onExport}>⬇ Сохранить переписку в файл</button>
          </section>

          <section className="t2-group">
            <div className="t2-group-title">Оформление</div>
            <div className="t2-seg">
              <button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}>🌙 Тёмная</button>
              <button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}>☀️ Светлая</button>
            </div>
            <div className="t2-seg">
              <button className={!compact ? 'active' : ''} onClick={() => setCompact(false)}>Обычная</button>
              <button className={compact ? 'active' : ''} onClick={() => setCompact(true)}>Компактная</button>
            </div>
            <Slider label="Размер текста" value={textSize} min={13} max={19} step={0.5} suffix=" px" onChange={setTextSize} />
            <Switch on={previews} onChange={setPreviews} label="Карточки ссылок" hint="Заголовок и картинка сайта под сообщением" />
          </section>

          <section className="t2-group">
            <div className="t2-group-title">Звук</div>
            <Switch on={sound} onChange={setSound} label="Звук сообщений" hint="Короткий сигнал при отправке и получении" />
            <Slider label="Громкость" value={volume} min={0} max={100} step={5} suffix="%" onChange={setVolume} />
            <button className="t2-menu-btn" onClick={onTestSound} disabled={!sound}>▶ Проверить звук</button>
          </section>

          <section className="t2-group">
            <div className="t2-group-title">Приложение</div>
            <button className="t2-menu-btn primary" onClick={askUpdate}>⟳ Проверить обновление</button>
            <p className="t2-note">Обновление скачивается прямо здесь: виден прогресс, после загрузки появится кнопка «Установить». Уведомления не нужны.</p>
            <button className="t2-menu-btn" onClick={() => { onClearCache(); notify('Кэш превью очищен'); }}>✦ Очистить кэш превью</button>
            <button className="t2-menu-btn" onClick={() => { onReset(); notify('Настройки сброшены'); }}>Сбросить настройки</button>
          </section>

          <section className="t2-group">
            <div className="t2-group-title">Диагностика уведомлений</div>

            <div className="diag-actions">
              <button className="t2-menu-btn primary" disabled={!!busy}
                onClick={() => run('read', () => readDiag(false), null)}>
                {busy === 'read' ? 'Читаем…' : '🔍 Показать состояние'}
              </button>
              <button className="t2-menu-btn fix" disabled={!!busy} onClick={repair}>
                {busy === 'repair' ? 'Починяем…' : '🔧 Починить уведомления'}
              </button>
            </div>

            {diag ? (
              <div className={`diag ${health}`}>
                <div className="diag-head">
                  <span className="diag-title">
                    {health === 'good' ? 'Всё работает' : health === 'warn' ? 'Сервис не на связи' : 'Нет токена — сервис не стартует'}
                  </span>
                  <span className="diag-ver">{diag.versionName} · сборка {diag.versionCode}</span>
                </div>
                <div className="diag-device">{diag.device}</div>
                <div className="diag-row"><span>Токен сохранён</span><Flag value={diag.hasToken} /></div>
                <div className="diag-row"><span>Сервис запущен</span><Flag value={diag.serviceRunning} /></div>
                <div className="diag-row"><span>Сокет подключён</span><Flag value={diag.socketConnected} /></div>
                <div className="diag-row"><span>Уведомления разрешены</span><Flag value={diag.notificationsEnabled} /></div>
                <div className="diag-row"><span>Батарея без ограничений</span><Flag value={diag.batteryUnrestricted} /></div>
                <div className="diag-row"><span>Канал сообщений</span><code>{diag.msgChannel}</code></div>
                <div className="diag-row"><span>Канал соединения</span><code>{diag.fgChannel}</code></div>
                {!diag.hasToken ? (
                  <p className="diag-hint">Нажмите «Починить уведомления» — токен будет передан сервису заново.</p>
                ) : !diag.serviceRunning ? (
                  <p className="diag-hint">Сервис остановлен системой. Разрешите автозапуск и запустите сервис кнопкой ниже.</p>
                ) : !diag.socketConnected ? (
                  <p className="diag-hint">Ждём соединение с chat.t2020.ru. Проверьте интернет и повторите состояние.</p>
                ) : (
                  <p className="diag-hint ok">Закройте приложение и отправьте сообщение с другого аккаунта — придёт пуш и значок.</p>
                )}
              </div>
            ) : null}

            {diagErr ? <p className="t2-note err">{diagErr}</p> : null}

            <div className="diag-grid">
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('notif', () => ChatService.testNotification(), 'Тестовое уведомление отправлено')}>
                🔔 Тест уведомления
              </button>
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('badge', () => ChatService.testBadge({ count: 5 }), 'Значок должен показать 5')}>
                🔢 Тест значка
              </button>
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('start', async () => {
                  await ChatService.startServiceNow();
                  await new Promise((r) => setTimeout(r, 1200));
                  await readDiag(true);
                }, 'Сервис запущен')}>
                ▶ Запустить сервис
              </button>
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('auto', () => ChatService.openAutoStart(), null)}>
                ⚙ Автозапуск
              </button>
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('nset', () => ChatService.openNotificationSettings(), null)}>
                ⚙ Уведомления
              </button>
              <button className="t2-menu-btn" disabled={!!busy}
                onClick={() => run('batt', () => ChatService.openBatterySettings(), null)}>
                ⚙ Батарея
              </button>
            </div>
            <p className="t2-note">
              Huawei: Настройки → Батарея → Запуск приложений → Chat T2020 → выключите «Управлять автоматически»
              и включите автозапуск, косвенный запуск и работу в фоне. Значки включаются в
              «Уведомления и строка состояния → Значки на иконках приложений».
            </p>
          </section>

          <section className="t2-group">
            <div className="t2-group-title">О приложении</div>
            <p className="t2-note">
              Chat T2020 — семейный мессенджер на своём сервере. Идея и эксплуатация — tulavolond,
              код реализован в соавторстве с Claude (Anthropic).
            </p>
            <a className="t2-menu-btn" href="https://claude.ai" target="_blank" rel="noreferrer noopener"
               style={{display:'block',textDecoration:'none'}}>↗ Claude — соавтор кода</a>
          </section>          

          <section className="t2-group">
            <div className="t2-group-title">Аккаунт</div>
            <button className="t2-menu-btn danger" onClick={() => { setOpen(false); logout(); }}>
              Выйти и войти другим аккаунтом
            </button>
            <p className="t2-note">После выхода пуши этого аккаунта останавливаются и включаются снова при входе.</p>
          </section>
        </div>
      </div>

      <style jsx>{`
        .diag-actions{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
        .diag-actions .t2-menu-btn{margin-bottom:0}
        .t2-menu-btn.fix{color:#fff;border-color:transparent;
          background:linear-gradient(135deg,var(--grass,#34d399),var(--cyan,#22d3ee));
          box-shadow:0 8px 22px rgba(34,211,238,.28)}
        .diag{border-radius:16px;padding:13px;margin-bottom:10px;
          background:var(--surface,#141a3d);border:1px solid var(--line2,rgba(140,160,255,.3))}
        .diag.good{border-color:rgba(52,211,153,.45);box-shadow:inset 0 0 0 1px rgba(52,211,153,.12)}
        .diag.warn{border-color:rgba(251,191,36,.45);box-shadow:inset 0 0 0 1px rgba(251,191,36,.12)}
        .diag.bad{border-color:rgba(251,113,133,.45);box-shadow:inset 0 0 0 1px rgba(251,113,133,.12)}
        .diag-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:4px}
        .diag-title{font-size:13.5px;font-weight:800;color:var(--ink,#eaeeff)}
        .diag.good .diag-title{color:var(--grass,#34d399)}
        .diag.warn .diag-title{color:var(--amber,#fbbf24)}
        .diag.bad .diag-title{color:var(--rose,#fb7185)}
        .diag-ver{margin-left:auto;font-size:11px;color:var(--ink3,#6f7ab0)}
        .diag-device{font-size:11.5px;color:var(--ink3,#6f7ab0);margin-bottom:9px}
        .diag-row{display:flex;align-items:center;justify-content:space-between;gap:10px;
          padding:6px 0;border-top:1px solid var(--line,rgba(140,160,255,.16));font-size:12.8px;color:var(--ink2,#a8b2e0)}
        .diag-row code{font-size:11.5px;color:var(--cyan,#22d3ee)}
        .flag{min-width:44px;text-align:center;padding:3px 9px;border-radius:99px;font-size:10.5px;font-weight:800;letter-spacing:.4px}
        .flag.yes{color:#062b1e;background:linear-gradient(135deg,#34d399,#22d3ee)}
        .flag.no{color:#fff;background:linear-gradient(135deg,#fb7185,#e935c1)}
        .flag.unk{color:var(--ink2,#a8b2e0);background:var(--surface2,#1b2350)}
        .diag-hint{margin:10px 0 0;font-size:11.8px;line-height:1.55;color:var(--amber,#fbbf24)}
        .diag-hint.ok{color:var(--grass,#34d399)}
        .diag-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
        .diag-grid .t2-menu-btn{margin-bottom:0;font-size:12.5px;padding:10px}
        @media(max-width:420px){.diag-grid{grid-template-columns:1fr}}
      `}</style>
    </>,
    document.body
  ) : null;

  return (
    <>
      <button className={`t2-brand${open ? ' open' : ''}`} onClick={() => setOpen((o) => !o)}
        aria-expanded={open} aria-haspopup="dialog" title="Меню приложения" aria-label="Меню приложения">
        <i aria-hidden="true">💬</i>
        <span>Chat T2020</span>
        <svg className="t2-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {overlay}
    </>
  );
}