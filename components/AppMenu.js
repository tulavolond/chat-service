import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');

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

export default function AppMenu({
  user, logout, connected, unread, roomsCount, onlineCount,
  theme, setTheme, sound, setSound, volume, setVolume,
  textSize, setTextSize, compact, setCompact, previews, setPreviews,
  onRefresh, onExport, onClearCache, onTestSound, onReset, onOpenInfo, notify,
}) {
  const [open, setOpen] = useState(false);
  const [upd, setUpd] = useState({ state: 'idle' });
  const panelRef = useRef(null);
  const native = Capacitor.isNativePlatform();

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const checkUpdate = async () => {
    if (!native) { setUpd({ state: 'web' }); return; }
    setUpd({ state: 'busy' });
    try {
      const r = await ChatService.checkUpdateNow();
      setUpd({ state: 'done', r });
    } catch (e) {
      setUpd({ state: 'err', msg: (e && e.message) || String(e) });
    }
  };

  const download = async (apkUrl) => {
    try {
      const d = await ChatService.downloadUpdate({ apkUrl });
      if (d && d.started === false) {
        notify('Разрешите установку из этого источника и повторите', 'err');
      } else {
        notify('Скачивание началось — нажмите на уведомление для установки');
        setOpen(false);
      }
    } catch (e) {
      notify((e && e.message) || 'Не удалось скачать обновление', 'err');
    }
  };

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
            <button className="t2-menu-btn primary" onClick={checkUpdate} disabled={upd.state === 'busy'}>
              {upd.state === 'busy' ? 'Проверяем…' : '⟳ Проверить обновление'}
            </button>
            {upd.state === 'web' ? <p className="t2-note">Открыта веб-версия — она обновляется сама при перезагрузке страницы.</p> : null}
            {upd.state === 'err' ? <p className="t2-note err">{upd.msg}</p> : null}
            {upd.state === 'done' ? (
              upd.r && upd.r.updateAvailable ? (
                <div className="t2-upd">
                  <p className="t2-note">Доступна версия <b>{upd.r.versionName}</b>{upd.r.notes ? ` — ${upd.r.notes}` : ''}</p>
                  <button className="t2-menu-btn primary" onClick={() => download(upd.r.apkUrl)}>Скачать и установить</button>
                </div>
              ) : (
                <p className="t2-note ok">Установлена последняя версия (сборка {upd.r ? upd.r.localCode : '—'}).</p>
              )
            ) : null}
            <p className="t2-note">Пуши работают, пока в шторке висит «На связи». Если пропадают — отключите оптимизацию батареи для Chat T2020 и разрешите автозапуск.</p>
            <button className="t2-menu-btn" onClick={() => { onClearCache(); notify('Кэш превью очищен'); }}>✦ Очистить кэш превью</button>
            <button className="t2-menu-btn" onClick={() => { onReset(); notify('Настройки сброшены'); }}>Сбросить настройки</button>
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