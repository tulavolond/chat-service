import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ChatService } from '../lib/chat-service';

const MAX_SEC = 300;
const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function VoiceRecorder({ onDone, onCancel, notify }) {
  const [sec, setSec] = useState(0);
  const [level, setLevel] = useState(0);
  const [state, setState] = useState('starting');
  const native = Capacitor.isNativePlatform();
  const webRef = useRef({ rec: null, stream: null, chunks: [], started: 0, raf: 0, ctx: null });
  const secRef = useRef(0);
  const stoppedRef = useRef(false);

  useEffect(() => {
    let levelTimer = null;
    let tick = null;
    let alive = true;

    const begin = async () => {
      try {
        if (native) {
          await ChatService.startVoice();
        } else {
          if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            throw new Error('Браузер не поддерживает запись звука');
          }
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
          const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
            .find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
          const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
          webRef.current.chunks = [];
          rec.ondataavailable = (e) => { if (e.data && e.data.size) webRef.current.chunks.push(e.data); };
          rec.start(200);
          webRef.current.rec = rec;
          webRef.current.stream = stream;
          webRef.current.started = Date.now();
          try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const an = ctx.createAnalyser();
            an.fftSize = 512;
            ctx.createMediaStreamSource(stream).connect(an);
            webRef.current.ctx = ctx;
            const buf = new Uint8Array(an.frequencyBinCount);
            const loop = () => {
              if (!alive) return;
              an.getByteTimeDomainData(buf);
              let peak = 0;
              for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128) / 128);
              setLevel(Math.min(1, peak * 1.6));
              webRef.current.raf = requestAnimationFrame(loop);
            };
            loop();
          } catch (e) {}
        }
        if (!alive) return;
        setState('recording');
        tick = setInterval(() => {
          secRef.current += 1;
          setSec(secRef.current);
          if (secRef.current >= MAX_SEC) finish();
        }, 1000);
        if (native) {
          levelTimer = setInterval(async () => {
            try { const r = await ChatService.voiceLevel(); setLevel(Math.min(1, Number(r?.level) || 0)); } catch (e) {}
          }, 140);
        }
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (/need_permission/i.test(msg)) notify('Разрешите доступ к микрофону и нажмите 🎤 ещё раз', 'err');
        else if (/denied|NotAllowed/i.test(msg)) notify('Доступ к микрофону запрещён', 'err');
        else notify('Микрофон: ' + msg, 'err');
        onCancel();
      }
    };

    begin();
    return () => {
      alive = false;
      clearInterval(tick);
      clearInterval(levelTimer);
      cancelAnimationFrame(webRef.current.raf);
      if (!stoppedRef.current) {
        if (native) ChatService.cancelVoice().catch(() => {});
        else {
          try { webRef.current.rec?.stop(); } catch (e) {}
          webRef.current.stream?.getTracks().forEach((t) => t.stop());
          try { webRef.current.ctx?.close(); } catch (e) {}
        }
      }
    };
  }, []); // eslint-disable-line

  const finish = async () => {
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    setState('saving');
    try {
      if (native) {
        const r = await ChatService.stopVoice();
        const bin = atob(r.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: r.mime || 'audio/mp4' });
        onDone(blob, Number(r.duration) || secRef.current || 1);
      } else {
        const w = webRef.current;
        const rec = w.rec;
        const duration = Math.max(1, Math.round((Date.now() - w.started) / 1000));
        const blob = await new Promise((resolve) => {
          if (!rec || rec.state === 'inactive') return resolve(new Blob(w.chunks, { type: rec?.mimeType || 'audio/webm' }));
          rec.onstop = () => resolve(new Blob(w.chunks, { type: rec.mimeType || 'audio/webm' }));
          try { rec.stop(); } catch (e) { resolve(new Blob(w.chunks, { type: 'audio/webm' })); }
        });
        w.stream?.getTracks().forEach((t) => t.stop());
        cancelAnimationFrame(w.raf);
        try { w.ctx?.close(); } catch (e) {}
        if (blob.size < 512 || duration < 1) { notify('Слишком короткая запись', 'err'); onCancel(); return; }
        onDone(blob, duration);
      }
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/too_short/i.test(msg)) notify('Слишком короткая запись', 'err');
      else notify('Не удалось сохранить запись: ' + msg, 'err');
      onCancel();
    }
  };

  const abort = async () => {
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    if (native) { try { await ChatService.cancelVoice(); } catch (e) {} }
    else {
      try { webRef.current.rec?.stop(); } catch (e) {}
      webRef.current.stream?.getTracks().forEach((t) => t.stop());
      cancelAnimationFrame(webRef.current.raf);
      try { webRef.current.ctx?.close(); } catch (e) {}
    }
    onCancel();
  };

  const bars = Array.from({ length: 22 }, (_, i) => {
    const wave = 0.22 + Math.abs(Math.sin((i / 22) * Math.PI * 2 + sec)) * 0.35;
    return Math.max(0.12, Math.min(1, wave + level * (0.5 + Math.abs(Math.sin(i * 1.7)) * 0.7)));
  });

  return (
    <div className="rec">
      <button className="rec-cancel" onClick={abort} title="Отменить запись" disabled={state === 'saving'}>✕</button>
      <span className={`rec-dot${state === 'recording' ? ' live' : ''}`} />
      <span className="rec-time">{fmt(sec)}</span>
      <div className="rec-wave" aria-hidden="true">
        {bars.map((h, i) => <i key={i} style={{ height: `${Math.round(h * 100)}%` }} />)}
      </div>
      <span className="rec-hint">{state === 'starting' ? 'готовим микрофон…' : state === 'saving' ? 'сохраняем…' : 'говорите'}</span>
      <button className="rec-stop" onClick={finish} disabled={state !== 'recording'} title="Остановить и прикрепить">■</button>
      <style jsx>{`
        .rec{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:16px;
          background:var(--surface);border:1px solid rgba(251,113,133,.5);box-shadow:0 0 0 4px rgba(251,113,133,.1)}
        .rec-cancel{width:38px;height:38px;flex:0 0 auto;border-radius:12px;color:var(--rose);
          background:var(--surface2);border:1px solid var(--line2);font-size:15px}
        .rec-dot{width:10px;height:10px;flex:0 0 auto;border-radius:50%;background:var(--rose)}
        .rec-dot.live{animation:pulse 1.1s infinite}
        @keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(251,113,133,.6)}70%{box-shadow:0 0 0 8px rgba(251,113,133,0)}}
        .rec-time{font-variant-numeric:tabular-nums;font-weight:800;font-size:14px;color:var(--ink);flex:0 0 auto}
        .rec-wave{flex:1;min-width:40px;display:flex;align-items:center;gap:2px;height:32px}
        .rec-wave i{flex:1;min-width:2px;border-radius:99px;background:linear-gradient(180deg,var(--rose),var(--magenta));transition:height .12s ease}
        .rec-hint{font-size:11.5px;color:var(--ink3);flex:0 0 auto}
        .rec-stop{width:46px;height:46px;flex:0 0 auto;border-radius:15px;color:#fff;font-size:15px;
          background:linear-gradient(135deg,var(--rose),var(--magenta));box-shadow:0 8px 22px rgba(251,113,133,.4)}
        .rec-stop:disabled{opacity:.5}
        @media(max-width:520px){.rec-hint{display:none}}
      `}</style>
    </div>
  );
}