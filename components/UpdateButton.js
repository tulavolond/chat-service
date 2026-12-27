import { useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');

export default function UpdateButton() {
  const [busy, setBusy] = useState(false);

  // В обычном браузере кнопку не показываем — только в Android-приложении
  if (!Capacitor.isNativePlatform()) return null;

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await ChatService.checkUpdateNow();
      if (!r.updateAvailable) {
        alert(`У вас последняя версия (код ${r.localCode}, на сервере ${r.serverCode}).`);
        return;
      }
      const ok = confirm(
        `Доступна версия ${r.versionName}.\n${r.notes || ''}\n\nСкачать и установить?`
      );
      if (!ok) return;

      const d = await ChatService.downloadUpdate({ apkUrl: r.apkUrl });
      if (d && d.started === false) {
        alert('Скачивание не началось. Если открылись настройки — разрешите «Установку неизвестных приложений» для Chat T2020 и нажмите кнопку ещё раз. Если загрузка уже идёт — дождитесь уведомления.');
      } else {
        alert('Скачивание началось. Когда появится уведомление «Обновление скачано» — нажмите на него для установки.');
      }
    } catch (e) {
      alert('Ошибка: ' + (e && e.message ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      className="btn btn-secondary shadow"
      onClick={onClick}
      disabled={busy}
      title="Обновить приложение"
      style={{
        position: 'fixed',
        left: 10,
        bottom: 70,
        zIndex: 1040,
        width: 42,
        height: 42,
        borderRadius: '50%',
        opacity: 0.9,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
      }}
    >
      {busy ? '…' : '⟳'}
    </button>
  );
}