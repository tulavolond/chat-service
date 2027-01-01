import { useEffect, useMemo, useRef, useState } from 'react';

const players = new Set();
const fmt = (s) => {
  const v = Math.max(0, Math.floor(Number(s) || 0));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};
const bars = (seed, n = 32) => {
  let h = 0;
  for (let i = 0; i < String(seed).length; i++) h = (h * 33 + String(seed).charCodeAt(i)) >>> 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    out.push(0.28 + ((h >>> 8) % 1000) / 1000 * 0.72);
  }
  return out;
};

export default function VoicePlayer({ src, duration, mine }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(Number(duration) || 0);
  const [rate, setRate] = useState(1);
  const [err, setErr] = useState(false);
  const shape = useMemo(() => bars(src), [src]);

  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    const pause = () => { try { a.pause(); } catch (e) {} };
    players.add(pause);
    const onTime = () => setCur(a.currentTime);
    const onMeta = () => { if (isFinite(a.duration) && a.duration > 0) setDur(a.duration); };
    const onEnd = () => { setPlaying(false); setCur(0); };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onErr = () => { setErr(true); setPlaying(false); };
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('loadedmetadata', onMeta);
    a.addEventListener('ended', onEnd);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('error', onErr);
    return () => {
      players.delete(pause);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('loadedmetadata', onMeta);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('error', onErr);
      try { a.pause(); } catch (e) {}
    };
  }, [src]);

  const toggle = async () => {
    const a = ref.current;
    if (!a) return;
    if (playing) { a.pause(); return; }
    players.forEach((p) => p());
    try { a.playbackRate = rate; await a.play(); } catch (e) { setErr(true); }
  };

  const seek = (e) => {
    const a = ref.current;
    if (!a || !dur) return;
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    a.currentTime = ratio * dur;
    setCur(a.currentTime);
  };

  const cycleRate = () => {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (ref.current) ref.current.playbackRate = next;
  };

  const progress = dur ? Math.min(1, cur / dur) : 0;

  return (
    <div className={`vp${mine ? ' mine' : ''}${err ? ' err' : ''}`}>
      <button className="vp-play" onClick={toggle} title={playing ? 'Пауза' : 'Слушать'} aria-label={playing ? 'Пауза' : 'Слушать'}>
        {err ? '!' : playing ? '❚❚' : '▶'}
      </button>
      <div className="vp-body">
        <div className="vp-wave" onClick={seek} role="slider" aria-valuenow={Math.round(progress * 100)} tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'ArrowRight' && ref.current) ref.current.currentTime = Math.min(dur, cur + 5); if (e.key === 'ArrowLeft' && ref.current) ref.current.currentTime = Math.max(0, cur - 5); }}>
          {shape.map((h, i) => (
            <i key={i} style={{ height: `${Math.round(h * 100)}%` }} className={i / shape.length <= progress ? 'on' : ''} />
          ))}
        </div>
        <div className="vp-meta">
          <span>{fmt(playing || cur ? cur : dur)}</span>
          <button className="vp-rate" onClick={cycleRate} title="Скорость">{rate}×</button>
          <span className="vp-total">{fmt(dur)}</span>
        </div>
      </div>
      <audio ref={ref} src={src} preload="metadata" />
      <style jsx>{`
        .vp{display:flex;align-items:center;gap:11px;min-width:230px;max-width:340px;padding:8px 10px;border-radius:14px;
          background:var(--surface2);border:1px solid var(--line);margin-bottom:4px}
        .vp.mine{background:rgba(0,0,0,.22);border-color:rgba(255,255,255,.22)}
        .vp.err{border-color:var(--rose)}
        .vp-play{width:40px;height:40px;flex:0 0 auto;border-radius:50%;display:grid;place-items:center;font-size:14px;color:#fff;
          background:linear-gradient(135deg,var(--indigo),var(--cyan));box-shadow:0 6px 18px rgba(59,90,240,.4);transition:.16s}
        .vp-play:hover{transform:scale(1.06)}
        .vp.mine .vp-play{background:rgba(255,255,255,.22);box-shadow:none}
        .vp-body{flex:1;min-width:0}
        .vp-wave{display:flex;align-items:center;gap:2px;height:30px;cursor:pointer}
        .vp-wave i{flex:1;min-width:2px;border-radius:99px;background:var(--line2);transition:background .12s}
        .vp-wave i.on{background:linear-gradient(180deg,var(--cyan),var(--indigo))}
        .vp.mine .vp-wave i{background:rgba(255,255,255,.3)}
        .vp.mine .vp-wave i.on{background:#fff}
        .vp-meta{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--ink2);margin-top:2px}
        .vp.mine .vp-meta{color:rgba(255,255,255,.85)}
        .vp-total{margin-left:auto;opacity:.7}
        .vp-rate{padding:2px 7px;border-radius:99px;font-size:10.5px;font-weight:800;
          background:var(--surface);border:1px solid var(--line2);color:var(--cyan)}
        .vp.mine .vp-rate{background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.3);color:#fff}
        audio{display:none}
      `}</style>
    </div>
  );
}