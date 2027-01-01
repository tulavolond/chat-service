import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import { io } from 'socket.io-client';
import { Capacitor } from '@capacitor/core';
import { ChatService } from '../lib/chat-service';
import { useAuth } from '../lib/auth-context';
import AppMenu from '../components/AppMenu';
import ImageViewer from '../components/ImageViewer';
import UpdatePrompt from '../components/UpdatePrompt';
import FileCard from '../components/FileCard';
import VoicePlayer from '../components/VoicePlayer';
import VoiceRecorder from '../components/VoiceRecorder';
import PinnedBar from '../components/PinnedBar';
import MediaCard from '../components/MediaCard';

const ADMIN_EMAIL = 'admin@t2020.ru';
const URL_RE = /(https?:\/\/[^\s<>"']+)/i;
const previewCache = new Map();
let audioCtx = null;

const DEFAULTS = { textSize: 14.6, compact: false, previews: true, volume: 70, sound: true };
const TARGET_BYTES = 700 * 1024;

function blip(kind, volume) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const peak = Math.max(0.0002, (volume / 100) * (kind === 'in' ? 0.09 : 0.055));
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(kind === 'in' ? 620 : 880, t);
    o.frequency.exponentialRampToValueAtTime(kind === 'in' ? 940 : 660, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + 0.24);
  } catch (e) {}
}

const hue = (s) => { let h = 0; for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) % 360; return h; };
const initials = (s) => String(s || '?').replace(/^#/, '').slice(0, 2).toUpperCase();
const timeOf = (d) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayOf = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const durOf = (s) => `${Math.floor((Number(s) || 0) / 60)}:${String(Math.floor((Number(s) || 0) % 60)).padStart(2, '0')}`;
const kb = (n) => (n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
const token = () => (typeof window === 'undefined' ? '' : localStorage.getItem('token') || '');
const authGet = (url) => fetch(url, { headers: { Authorization: `Bearer ${token()}` } })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
const readNum = (k, d) => { const v = Number(localStorage.getItem(k)); return Number.isFinite(v) && v > 0 ? v : d; };
const readBool = (k, d) => { const v = localStorage.getItem(k); return v === null ? d : v === '1'; };

async function prepareImage(file) {
  let bitmap = null, objUrl = null, img = null;
  try {
    if (typeof createImageBitmap === 'function') {
      try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
      catch (e) { try { bitmap = await createImageBitmap(file); } catch (e2) { bitmap = null; } }
    }
    if (!bitmap) {
      objUrl = URL.createObjectURL(file);
      img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => rej(new Error('Телефон не смог открыть этот формат. Выберите фото JPEG или PNG.'));
        im.src = objUrl;
      });
    }
    const sw = bitmap ? bitmap.width : img.naturalWidth;
    const sh = bitmap ? bitmap.height : img.naturalHeight;
    if (!sw || !sh) throw new Error('Изображение пустое или повреждено');
    const src = bitmap || img;
    let max = 1600, q = 0.82, blob = null, w = sw, h = sh;
    for (let i = 0; i < 8; i++) {
      const scale = Math.min(1, max / Math.max(sw, sh));
      w = Math.max(1, Math.round(sw * scale));
      h = Math.max(1, Math.round(sh * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(src, 0, 0, w, h);
      blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', q));
      if (!blob) throw new Error('Не удалось обработать изображение');
      if (blob.size <= TARGET_BYTES || max <= 640) break;
      if (q > 0.56) q = Math.max(0.5, q - 0.12); else max = Math.round(max * 0.8);
    }
    return { blob, width: w, height: h };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    if (objUrl) URL.revokeObjectURL(objUrl);
  }
}

function xhrUpload({ path, blob, headers, onProgress, timeout = 600000 }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${token()}`);
    Object.entries(headers || {}).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.timeout = timeout;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let d = {};
      try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && d.url) return resolve(d);
      if (xhr.status === 413) return reject(new Error('Сервер отклонил файл как слишком большой'));
      if (xhr.status === 401) return reject(new Error('Сессия истекла — войдите заново'));
      reject(new Error(d.error || `Ошибка загрузки (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Сеть оборвалась при загрузке'));
    xhr.ontimeout = () => reject(new Error('Загрузка заняла слишком много времени'));
    xhr.send(blob);
  });
}

function Avatar({ name, size, live }) {
  const h = hue(name);
  return (
    <div className={`t2-avatar${size === 'sm' ? ' sm' : ''}`}
      style={{ background: `linear-gradient(135deg,hsl(${h} 72% 52%),hsl(${(h + 58) % 360} 78% 44%))` }}>
      {initials(name)}
      {live ? <i className="t2-live" /> : null}
    </div>
  );
}

function ChatImage({ src, onOpen }) {
  const [state, setState] = useState('load');
  const [bust, setBust] = useState(0);
  const full = bust ? `${src}?r=${bust}` : src;
  return (
    <div className={`t2-imgwrap${state === 'ok' ? ' ready' : ''}`}>
      {state !== 'err' ? (
        <img className={`t2-img${state === 'ok' ? ' ok' : ''}`} src={full} alt="Фотография"
          loading="lazy" decoding="async"
          onLoad={() => setState('ok')} onError={() => setState('err')}
          onClick={() => { if (state === 'ok') onOpen(); }} />
      ) : (
        <div className="t2-img-fallback">
          <span>Фото не загрузилось</span>
          <button className="t2-btn ghost" onClick={() => { setState('load'); setBust(Date.now()); }}>Повторить</button>
        </div>
      )}
      {state === 'load' ? <div className="t2-img-skel" /> : null}
    </div>
  );
}

function LinkCard({ url }) {
  const [data, setData] = useState(previewCache.get(url) || null);
  useEffect(() => {
    if (previewCache.has(url)) { setData(previewCache.get(url)); return; }
    let alive = true;
    authGet(`/api/link-preview?url=${encodeURIComponent(url)}`)
      .then((d) => { previewCache.set(url, d); if (alive) setData(d); })
      .catch(() => { const f = { ok: false }; previewCache.set(url, f); if (alive) setData(f); });
    return () => { alive = false; };
  }, [url]);
  if (!data) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
  if (!data.ok || !data.title) {
    return (
      <a className="t2-link" href={url} target="_blank" rel="noreferrer noopener">
        <div className="t2-link-body"><div className="t2-link-site">{host}</div>
          <div className="t2-link-title">Открыть ссылку</div></div>
      </a>
    );
  }
  return (
    <a className="t2-link" href={url} target="_blank" rel="noreferrer noopener">
      {data.image ? <img src={data.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
      <div className="t2-link-body">
        <div className="t2-link-site">{data.siteName || host}</div>
        <div className="t2-link-title">{data.title}</div>
        {data.description ? <div className="t2-link-desc">{data.description}</div> : null}
      </div>
    </a>
  );
}

function RichText({ text }) {
  const parts = [];
  let rest = String(text || '');
  let i = 0;
  while (rest) {
    const m = URL_RE.exec(rest);
    if (!m) { parts.push(rest); break; }
    if (m.index > 0) parts.push(rest.slice(0, m.index));
    parts.push(<a key={`l${i++}`} href={m[0]} target="_blank" rel="noreferrer noopener">{m[0]}</a>);
    rest = rest.slice(m.index + m[0].length);
  }
  return <div className="t2-text">{parts}</div>;
}

export default function Home({ theme, setTheme }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();

  const [rooms, setRooms] = useState([]);
  const [online, setOnline] = useState([]);
  const [currentRoom, setCurrentRoom] = useState('general');
  const [messages, setMessages] = useState([]);
  const [pinned, setPinned] = useState([]);
  const [reads, setReads] = useState({});
  const [text, setText] = useState('');
  const [pending, setPending] = useState(null);
  const [fileAttach, setFileAttach] = useState(null);
  const [voiceAttach, setVoiceAttach] = useState(null);
  const [recording, setRecording] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [connected, setConnected] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [typing, setTyping] = useState([]);
  const [sideOpen, setSideOpen] = useState(false);
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [picker, setPicker] = useState(false);
  const [users, setUsers] = useState([]);
  const [userQuery, setUserQuery] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [roomModal, setRoomModal] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [toast, setToast] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState('');
  const [highlight, setHighlight] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteWord, setDeleteWord] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [sound, setSound] = useState(DEFAULTS.sound);
  const [volume, setVolume] = useState(DEFAULTS.volume);
  const [textSize, setTextSize] = useState(DEFAULTS.textSize);
  const [compact, setCompact] = useState(DEFAULTS.compact);
  const [previews, setPreviews] = useState(DEFAULTS.previews);

  const socketRef = useRef(null);
  const endRef = useRef(null);
  const fileRef = useRef(null);
  const camRef = useRef(null);
  const anyRef = useRef(null);
  const taRef = useRef(null);
  const typingTimer = useRef(null);
  const roomRef = useRef(currentRoom);
  const roomsRef = useRef([]);
  const soundRef = useRef(sound);
  const volRef = useRef(volume);
  const undoRef = useRef(null);
  const pendingRef = useRef(null);
  const fileAttachRef = useRef(null);
  const voiceAttachRef = useRef(null);
  const deletingRef = useRef(false);
  const msgsRef = useRef([]);

  useEffect(() => {
    const apply = () => {
      const vv = window.visualViewport;
      const h = vv ? vv.height : window.innerHeight;
      if (h > 0) document.documentElement.style.setProperty('--t2-vh', `${Math.round(h)}px`);
    };
    apply();
    const vv = window.visualViewport;
    if (vv) { vv.addEventListener('resize', apply); vv.addEventListener('scroll', apply); }
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      if (vv) { vv.removeEventListener('resize', apply); vv.removeEventListener('scroll', apply); }
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
  }, []);

  useEffect(() => {
    setSound(readBool('chat-sound', DEFAULTS.sound));
    setVolume(readNum('chat-volume', DEFAULTS.volume));
    setTextSize(readNum('chat-text-size', DEFAULTS.textSize));
    setCompact(readBool('chat-compact', DEFAULTS.compact));
    setPreviews(readBool('chat-previews', DEFAULTS.previews));
  }, []);

  useEffect(() => { roomRef.current = currentRoom; }, [currentRoom]);
  useEffect(() => { roomsRef.current = rooms; }, [rooms]);
  useEffect(() => { msgsRef.current = messages; }, [messages]);
  useEffect(() => { deletingRef.current = deleting; }, [deleting]);
  useEffect(() => { soundRef.current = sound; localStorage.setItem('chat-sound', sound ? '1' : '0'); }, [sound]);
  useEffect(() => { volRef.current = volume; localStorage.setItem('chat-volume', String(volume)); }, [volume]);
  useEffect(() => {
    localStorage.setItem('chat-text-size', String(textSize));
    document.documentElement.style.setProperty('--t2-msg-size', `${textSize}px`);
  }, [textSize]);
  useEffect(() => {
    localStorage.setItem('chat-compact', compact ? '1' : '0');
    document.documentElement.setAttribute('data-compact', compact ? '1' : '0');
  }, [compact]);
  useEffect(() => { localStorage.setItem('chat-previews', previews ? '1' : '0'); }, [previews]);
  useEffect(() => { if (!loading && !user) router.push('/login'); }, [user, loading, router]);
  useEffect(() => () => { if (pendingRef.current?.preview) URL.revokeObjectURL(pendingRef.current.preview); }, []);

  const notify = useCallback((msg, kind, undo) => {
    setToast({ msg, kind, undo });
    clearTimeout(undoRef.current);
    undoRef.current = setTimeout(() => setToast(null), undo ? 7000 : 4200);
  }, []);

  const clearPending = useCallback(() => {
    if (pendingRef.current?.preview) URL.revokeObjectURL(pendingRef.current.preview);
    pendingRef.current = null; setPending(null);
    fileAttachRef.current = null; setFileAttach(null);
    if (voiceAttachRef.current?.preview) URL.revokeObjectURL(voiceAttachRef.current.preview);
    voiceAttachRef.current = null; setVoiceAttach(null);
    setUploadPct(0);
  }, []);

  const loadRooms = useCallback(async () => {
    if (!user) return;
    try {
      const d = await authGet('/api/rooms');
      setRooms(d.rooms || []);
      setOnline((d.online || []).map(Number));
      setReads((prev) => {
        const next = { ...prev };
        (d.rooms || []).forEach((r) => {
          if (r.type === 'dm') next[r.roomId] = Math.max(Number(next[r.roomId]) || 0, Number(r.peerReadId) || 0);
        });
        return next;
      });
    } catch (e) {}
  }, [user]);

  const markRead = useCallback(async (roomId, lastId) => {
    if (!user || !lastId) return;
    try {
      await fetch('/api/rooms/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ roomId, lastMessageId: lastId }),
      });
      setRooms((prev) => prev.map((r) => (r.roomId === roomId ? { ...r, unreadCount: 0 } : r)));
    } catch (e) {}
  }, [user]);

  const loadMessages = useCallback(async (roomId) => {
    setLoadingMsgs(true);
    try {
      const d = await authGet(`/api/messages?roomId=${encodeURIComponent(roomId)}&limit=60`);
      const list = d.messages || [];
      setMessages(list);
      setPinned(d.pinned || []);
      if (list.length) markRead(roomId, list[list.length - 1].id);
    } catch (e) {
      setMessages([]); setPinned([]);
      notify('Не удалось загрузить сообщения', 'err');
    } finally { setLoadingMsgs(false); }
  }, [markRead, notify]);

  useEffect(() => { if (user) { loadRooms(); loadMessages(currentRoom); } }, [user]); // eslint-disable-line
  useEffect(() => {
    if (!user) return;
    const t = setInterval(loadRooms, 15000);
    return () => clearInterval(t);
  }, [user, loadRooms]);

  useEffect(() => {
    if (!user) return;
    const socket = io({ path: '/socket.io', auth: { token: token(), client: 'web' } });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('join', roomRef.current);
      if (Capacitor.isNativePlatform()) { const t = token(); if (t) ChatService.start({ token: t }).catch(() => {}); }
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err) => { setConnected(false); console.error('socket connect_error:', err.message); });
    socket.on('presence', ({ online: ids }) => setOnline((ids || []).map(Number)));
    socket.on('roomsReady', () => loadRooms());
    socket.on('error', (e) => notify((e && e.message) || 'Ошибка сокета', 'err'));

    socket.on('readReceipt', ({ roomId, userId, lastReadId }) => {
      if (Number(userId) === Number(user.id)) return;
      setReads((prev) => ({ ...prev, [roomId]: Math.max(Number(prev[roomId]) || 0, Number(lastReadId) || 0) }));
    });

    socket.on('message', (msg) => {
      if (!roomsRef.current.some((r) => r.roomId === msg.roomId)) loadRooms();
      setRooms((prev) => prev.map((r) => r.roomId === msg.roomId ? {
        ...r, lastId: msg.id,
        lastMessage: { ...msg, preview: msg.text || (msg.imageUrl ? '📷 Фото' : '') },
        unreadCount: msg.roomId === roomRef.current || Number(msg.userId) === Number(user.id) ? 0 : (r.unreadCount || 0) + 1,
      } : r).sort((a, b) => b.lastId - a.lastId));

      if (msg.roomId !== roomRef.current) {
        if (Number(msg.userId) !== Number(user.id) && soundRef.current) blip('in', volRef.current);
        return;
      }
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.clientId && m.clientId === msg.clientId);
        if (idx >= 0) { const copy = prev.slice(); copy[idx] = { ...msg, clientId: msg.clientId }; return copy; }
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (Number(msg.userId) !== Number(user.id)) {
        if (soundRef.current) blip('in', volRef.current);
        markRead(msg.roomId, msg.id);
      }
    });

    socket.on('messageEdited', ({ id, text: t, editedAt }) =>
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, text: t, editedAt } : m))));
    socket.on('messageDeleted', ({ id }) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? {
        ...m, deleted: 1, text: '', imageUrl: null, imageFullUrl: null,
        fileUrl: null, fileName: null, fileSize: null, fileMime: null,
        audioUrl: null, audioDuration: null, pinned: 0,
      } : m)));
      setPinned((prev) => prev.filter((p) => p.id !== id));
    });
    socket.on('messageRestored', (msg) =>
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...msg } : m))));

    socket.on('messagePinned', ({ id, roomId, pinned: on, message }) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, pinned: on ? 1 : 0 } : m)));
      if (roomId !== roomRef.current) return;
      setPinned((prev) => {
        const rest = prev.filter((p) => p.id !== id);
        return on && message ? [message, ...rest].slice(0, 5) : rest;
      });
    });

    socket.on('roomDeleted', ({ roomId, by }) => {
      loadRooms();
      if (roomRef.current === roomId) {
        setCurrentRoom('general');
        roomRef.current = 'general';
        setMessages([]); setPinned([]); setDrawer(false);
        socket.emit('join', 'general');
        loadMessages('general');
        if (!deletingRef.current) notify(`Комната #${roomId} удалена администратором${by ? ` (${by})` : ''}`, 'err');
      }
    });

    socket.on('userTyping', ({ roomId, username }) => {
      if (roomId !== roomRef.current) return;
      setTyping((p) => (p.includes(username) ? p : [...p, username]));
    });
    socket.on('userStopTyping', ({ username }) => setTyping((p) => p.filter((u) => u !== username)));

    return () => { clearTimeout(typingTimer.current); socket.disconnect(); };
  }, [user]); // eslint-disable-line

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, typing.length]);

  useEffect(() => {
    if (query.trim().length < 2) { setResults(null); return; }
    const t = setTimeout(() => {
      authGet(`/api/messages?q=${encodeURIComponent(query.trim())}`)
        .then((d) => setResults(d.messages || []))
        .catch(() => setResults([]));
    }, 320);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!picker) return;
    authGet('/api/users').then((d) => setUsers(d.users || [])).catch(() => setUsers([]));
  }, [picker]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (lightbox) setLightbox(null);
      else if (deleteTarget && !deleting) { setDeleteTarget(null); setDeleteWord(''); }
      else if (picker) setPicker(false);
      else if (roomModal) setRoomModal(false);
      else if (drawer) setDrawer(false);
      else if (editing) setEditing(null);
      else if (sideOpen) setSideOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, deleteTarget, deleting, picker, roomModal, drawer, editing, sideOpen]);

  const visibleRooms = useMemo(() => rooms.filter((r) => {
    if (filter === 'unread') return r.unreadCount > 0;
    if (filter === 'dm') return r.type === 'dm';
    if (filter === 'rooms') return r.type === 'room';
    return true;
  }), [rooms, filter]);

  const active = rooms.find((r) => r.roomId === currentRoom);
  const title = active ? active.title : currentRoom;
  const isDmRoom = active?.type === 'dm';
  const peerOnline = isDmRoom ? online.includes(Number(active.peer?.id)) : false;
  const peerReadId = Number(reads[currentRoom] ?? active?.peerReadId ?? 0);
  const media = useMemo(() => messages.filter((m) => m.imageUrl && !m.deleted), [messages]);
  const files = useMemo(() => messages.filter((m) => m.fileUrl && !m.deleted), [messages]);
  const voices = useMemo(() => messages.filter((m) => m.audioUrl && !m.deleted), [messages]);
  const totalUnread = rooms.reduce((s, r) => s + (r.unreadCount || 0), 0);
  const isAdmin = String(user?.email || '').toLowerCase() === ADMIN_EMAIL;
  const canPin = isDmRoom || isAdmin;
  const subtitle = typing.length ? `${typing.join(', ')} печатает…`
    : isDmRoom ? (peerOnline ? 'в сети' : 'не в сети') : 'Общая комната';

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    ChatService.setBadge({ count: totalUnread }).catch(() => {});
  }, [totalUnread]);

  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform()) return;
    const t = token();
    if (t) ChatService.start({ token: t }).catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      if (Capacitor.isNativePlatform()) { const t = token(); if (t) ChatService.start({ token: t }).catch(() => {}); }
      loadRooms();
      const list = msgsRef.current;
      if (list.length) markRead(roomRef.current, list[list.length - 1].id);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [user, loadRooms, markRead]);

  const toggleSide = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) setSideOpen((o) => !o);
    else setSideCollapsed((c) => !c);
  };

  const openRoom = useCallback(async (roomId) => {
    setCurrentRoom(roomId);
    roomRef.current = roomId;
    setTyping([]); setSideOpen(false); setQuery(''); setResults(null);
    setMessages([]); setPinned([]);
    socketRef.current?.emit('join', roomId);
    await loadMessages(roomId);
  }, [loadMessages]);

  const jumpTo = useCallback(async (roomId, id) => {
    if (roomId !== roomRef.current) await openRoom(roomId);
    setHighlight(id);
    setTimeout(() => {
      const el = document.getElementById(`msg-${id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else notify('Сообщение выше загруженной истории', 'err');
    }, 240);
    setTimeout(() => setHighlight(null), 2200);
  }, [openRoom, notify]);

  const startDm = async (peerId) => {
    try {
      const r = await fetch('/api/dm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ peerId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      setPicker(false);
      await loadRooms();
      await openRoom(d.roomId);
    } catch (e) { notify(e.message, 'err'); }
  };

  const createRoom = async () => {
    const name = newRoom.trim().toLowerCase().replace(/\s+/g, '-');
    if (!/^[a-z0-9-]{2,32}$/.test(name)) { notify('Только латиница, цифры и дефис (2–32)', 'err'); return; }
    setRoomModal(false); setNewRoom('');
    socketRef.current?.emit('join', name);
    await openRoom(name);
    await loadRooms();
  };

  const askDeleteRoom = () => {
    if (!isAdmin || !active || active.type !== 'room') return;
    setDeleteWord('');
    setDeleteTarget({ roomId: active.roomId, messages: messages.length, media: media.length });
  };

  const closeDelete = () => { if (!deleting) { setDeleteTarget(null); setDeleteWord(''); } };

  const deleteRoom = async () => {
    if (!deleteTarget || deleting || deleteWord.trim() !== deleteTarget.roomId) return;
    setDeleting(true); deletingRef.current = true;
    try {
      const r = await fetch('/api/rooms/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ roomId: deleteTarget.roomId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Не удалось удалить комнату');
      const gone = deleteTarget.roomId;
      setDeleteTarget(null); setDeleteWord(''); setDrawer(false);
      await loadRooms();
      if (roomRef.current === gone) await openRoom('general');
      notify(`Комната #${gone} удалена · сообщений: ${d.deletedMessages ?? 0}`);
    } catch (e) {
      notify((e && e.message) || 'Не удалось удалить комнату', 'err');
    } finally { setDeleting(false); deletingRef.current = false; }
  };

  const pickImage = async (file) => {
    if (!file) return;
    if (file.type && !/^image\//i.test(file.type)) { notify('Можно отправлять только изображения', 'err'); return; }
    setUploading(true); setUploadPct(0);
    try {
      const { blob, width, height } = await prepareImage(file);
      if (pendingRef.current?.preview) URL.revokeObjectURL(pendingRef.current.preview);
      const original = file.size <= 20 * 1024 * 1024 ? file : null;
      const p = { blob, original, preview: URL.createObjectURL(blob), name: file.name || 'photo.jpg', size: blob.size, origSize: original ? original.size : 0, width, height };
      pendingRef.current = p; setPending(p);
      notify(original ? `Фото готово · оригинал ${kb(original.size)}` : `Фото готово: ${width}×${height}, ${kb(blob.size)}`);
    } catch (e) { notify((e && e.message) || 'Не удалось обработать фото', 'err'); }
    finally { setUploading(false); }
  };

  const pickAnyFile = async (file) => {
    if (!file) return;
    if (/^image\//i.test(file.type || '')) { await pickImage(file); return; }
    const isMedia = /^(audio|video)\//i.test(file.type || '');
    const limit = isMedia ? 500 * 1024 * 1024 : 25 * 1024 * 1024;
    if (file.size > limit) { notify(`Файл больше ${isMedia ? '500' : '25'} МБ`, 'err'); return; }
    if (isMedia && file.size > 25 * 1024 * 1024) {
      const ok = window.confirm(
        `Файл ${kb(file.size)} будет доступен для скачивания и просмотра 7 дней, затем автоматически удалится.\nПродолжить?`
      );
      if (!ok) return;
    }
    const p = {
      file, name: file.name || 'file.bin', size: file.size,
      mime: file.type || 'application/octet-stream', media: isMedia,
      expiresAt: isMedia && file.size > 25 * 1024 * 1024 ? new Date(Date.now() + 7 * 864e5).toISOString() : null,
    };
    fileAttachRef.current = p; setFileAttach(p);
    notify(`Файл готов: ${p.name} · ${kb(p.size)}`);
  };

  const onVoiceDone = (blob, duration) => {
    if (voiceAttachRef.current?.preview) URL.revokeObjectURL(voiceAttachRef.current.preview);
    const p = { blob, duration, preview: URL.createObjectURL(blob), size: blob.size };
    voiceAttachRef.current = p; setVoiceAttach(p);
    setRecording(false);
    notify(`Голосовое готово · ${durOf(duration)}`);
  };

  const openCamera = async () => {
    if (!Capacitor.isNativePlatform()) { camRef.current?.click(); return; }
    try {
      const r = await ChatService.takePhoto();
      if (!r || !r.base64) return;
      const bin = atob(r.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await pickImage(new File([bytes], `camera-${Date.now()}.jpg`, { type: r.mime || 'image/jpeg' }));
    } catch (e) {
      const msg = String((e && e.message) || e || '');
      if (/cancel/i.test(msg)) return;
      if (/not implemented|not available/i.test(msg)) {
        notify('Камера заработает после обновления приложения. Пока открываю галерею.', 'err');
        camRef.current?.click();
        return;
      }
      notify('Камера: ' + msg, 'err');
    }
  };

  const send = async () => {
    const body = text.trim();
    const attach = pendingRef.current;
    const fileAtt = fileAttachRef.current;
    const voiceAtt = voiceAttachRef.current;
    if ((!body && !attach && !fileAtt && !voiceAtt) || !socketRef.current || !connected) return;
    const clientId = `c${Date.now()}${Math.random().toString(16).slice(2, 8)}`;
    let imageUrl = null, imageFullUrl = null, fileUrl = null, fileName = null, fileSize = null, fileMime = null;
    let audioUrl = null, audioDuration = null;
    let fileExpiresAt = null;

    const hasOrig = !!(attach && attach.original);
    const steps = (attach ? (hasOrig ? 2 : 1) : 0) + (fileAtt ? 1 : 0) + (voiceAtt ? 1 : 0);
    let step = 0;
    const prog = (p) => setUploadPct(Math.round(((step + p / 100) / Math.max(1, steps)) * 100));

    if (steps) { setUploading(true); setUploadPct(0); }
    try {
      if (attach) {
        const d1 = await xhrUpload({ path: '/api/upload', blob: attach.blob, onProgress: prog });
        imageUrl = d1.url; step++;
        if (hasOrig) {
          try { const d2 = await xhrUpload({ path: '/api/upload', blob: attach.original, onProgress: prog }); imageFullUrl = d2.url; }
          catch (e) { imageFullUrl = null; }
          step++;
        }
      }
      if (fileAtt) {
        const endpoint = fileAtt.media ? '/api/upload-media' : '/api/upload-file';
        const d3 = await xhrUpload({
          path: endpoint, blob: fileAtt.file, onProgress: prog,
          headers: { 'x-file-name': encodeURIComponent(fileAtt.name), 'x-file-type': fileAtt.mime },
        });
        fileUrl = d3.url; fileName = d3.name; fileSize = d3.size; fileMime = d3.mime;
        fileExpiresAt = d3.expiresAt || null;
        step++;
      }
      if (voiceAtt) {
        const d4 = await xhrUpload({
          path: '/api/upload-voice', blob: voiceAtt.blob, onProgress: prog,
          headers: { 'x-audio-duration': String(voiceAtt.duration) },
        });
        audioUrl = d4.url; audioDuration = d4.duration; step++;
      }
    } catch (e) {
      setUploading(false); setUploadPct(0);
      notify((e && e.message) || 'Не удалось загрузить вложение', 'err');
      return;
    }
    setUploading(false); setUploadPct(0);

    const fallback = imageUrl ? '📷 Фото' : audioUrl ? '🎤 Голосовое сообщение' : `📎 ${fileName}`;
    setMessages((p) => [...p, {
      id: clientId, clientId, roomId: currentRoom, userId: user.id, username: user.username,
      text: body || fallback, imageUrl, imageFullUrl, fileUrl, fileName, fileSize, fileMime,
      audioUrl, audioDuration, pinned: 0, deleted: 0, editedAt: null,
      expiresAt: fileExpiresAt, keepFile: 0, fileExpired: 0,
      createdAt: new Date().toISOString(), pending: true,
    }]);
    socketRef.current.emit('sendMessage', {
      roomId: currentRoom, text: body, imageUrl, imageFullUrl,
      fileUrl, fileName, fileSize, fileMime, audioUrl, audioDuration, clientId,
    });
    socketRef.current.emit('stopTyping', { roomId: currentRoom });
    setText(''); clearPending();
    if (taRef.current) taRef.current.style.height = 'auto';
    if (soundRef.current) blip('out', volRef.current);
    setTimeout(() => {
      setMessages((p) => p.map((m) => (m.clientId === clientId && m.pending ? { ...m, failed: true, pending: false } : m)));
    }, 30000);
  };

  const onType = (e) => {
    const v = e.target.value;
    setText(v);
    e.target.style.height = 'auto';
    e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
    if (!socketRef.current) return;
    if (!v.trim()) { socketRef.current.emit('stopTyping', { roomId: currentRoom }); return; }
    socketRef.current.emit('typing', { roomId: currentRoom });
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => socketRef.current?.emit('stopTyping', { roomId: currentRoom }), 1800);
  };

  const removeMessage = (m) => {
    setMessages((p) => p.map((x) => (x.id === m.id ? {
      ...x, deleted: 1, text: '', imageUrl: null, imageFullUrl: null,
      fileUrl: null, fileName: null, audioUrl: null, pinned: 0,
    } : x)));
    setPinned((p) => p.filter((x) => x.id !== m.id));
    socketRef.current?.emit('deleteMessage', { id: m.id });
    notify('Сообщение удалено', null, () => {
      socketRef.current?.emit('restoreMessage', { id: m.id });
      setToast(null);
    });
  };

  const togglePin = (m) => {
    if (!canPin) { notify('Закреплять в комнатах может только администратор', 'err'); return; }
    socketRef.current?.emit('pinMessage', { id: m.id, pinned: !m.pinned });
  };

  const saveEdit = () => {
    const t = editText.trim();
    if (!t) return;
    socketRef.current?.emit('editMessage', { id: editing, text: t });
    setMessages((p) => p.map((m) => (m.id === editing ? { ...m, text: t, editedAt: new Date().toISOString() } : m)));
    setEditing(null);
  };

  const exportChat = () => {
    const lines = messages.map((m) => {
      const stamp = new Date(m.createdAt).toLocaleString('ru-RU');
      const src = m.imageFullUrl || m.imageUrl || m.fileUrl || m.audioUrl;
      const body = m.deleted ? '[удалено]' : [m.text, src ? `${window.location.origin}${src}` : ''].filter(Boolean).join(' ');
      return `[${stamp}] ${m.username}: ${body}`;
    });
    const head = `Chat T2020 — ${isDmRoom ? '' : '#'}${title}\nЭкспорт: ${new Date().toLocaleString('ru-RU')}\n\n`;
    const blob = new Blob([head + lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `chat-${currentRoom}-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    notify('Переписка сохранена в файл');
  };

  const resetSettings = () => {
    setTheme('dark'); setSound(DEFAULTS.sound); setVolume(DEFAULTS.volume);
    setTextSize(DEFAULTS.textSize); setCompact(DEFAULTS.compact); setPreviews(DEFAULTS.previews);
  };

  if (loading || !user) return <div className="t2-center"><div className="t2-spin" /></div>;

  const deleteReady = !!deleteTarget && deleteWord.trim() === deleteTarget.roomId && !deleting;
  const hasAttach = !!(pending || fileAttach || voiceAttach);
  const canSend = connected && !uploading && !recording && (!!text.trim() || hasAttach);

  return (
    <div className="t2-app"
      onDragOver={(e) => { e.preventDefault(); if (e.dataTransfer?.types?.includes('Files')) setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); pickAnyFile(e.dataTransfer.files?.[0]); }}>
      <Head>
        <title>{totalUnread ? `(${totalUnread}) ` : ''}Chat T2020</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <div className="t2-bg" /><div className="t2-grain" />

      <header className="t2-bar">
        <button className="t2-iconbtn t2-burger" onClick={toggleSide}
          title={totalUnread ? `Непрочитанных: ${totalUnread}` : 'Список чатов'}
          aria-label={`Список чатов${totalUnread ? `, непрочитанных: ${totalUnread}` : ''}`}>
          <span aria-hidden="true">☰</span>
          {totalUnread > 0 ? <b className="t2-burger-badge">{totalUnread > 99 ? '99+' : totalUnread}</b> : null}
        </button>

        <div className="t2-bar-title">
          <Avatar name={title} size="sm" live={peerOnline} />
          <div className="t2-bar-text">
            <h1>{isDmRoom ? '' : '# '}{title}</h1>
            <div className="t2-bar-sub">{subtitle}</div>
          </div>
        </div>

        <span className={`t2-conn ${connected ? 'on' : 'off'}`} title={connected ? 'Соединение активно' : 'Нет соединения'}>
          <i className="t2-dot" /><span>{connected ? 'Online' : 'Offline'}</span>
        </span>

        <button className="t2-iconbtn" onClick={() => setSound((s) => !s)}
          title={sound ? 'Выключить звук' : 'Включить звук'} aria-label="Звук сообщений">
          {sound ? '🔊' : '🔇'}
        </button>
        <button className="t2-iconbtn t2-wide" onClick={() => setDrawer((d) => !d)} title="Информация и медиа">ℹ️</button>

        <AppMenu
          user={user} logout={logout} connected={connected} unread={totalUnread}
          roomsCount={rooms.length} onlineCount={online.length}
          theme={theme} setTheme={setTheme}
          sound={sound} setSound={setSound} volume={volume} setVolume={setVolume}
          textSize={textSize} setTextSize={setTextSize}
          compact={compact} setCompact={setCompact}
          previews={previews} setPreviews={setPreviews}
          onRefresh={loadRooms} onExport={exportChat}
          onClearCache={() => previewCache.clear()}
          onTestSound={() => blip('in', volume)}
          onReset={resetSettings}
          onOpenInfo={() => setDrawer(true)}
          notify={notify}
        />
      </header>

      <div className={`t2-body${sideCollapsed ? ' side-collapsed' : ''}`}>
        <aside className={`t2-side${sideOpen ? ' open' : ''}`}>
          <div className="t2-search">
            <div className="t2-field">
              <span>🔍</span>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск по сообщениям…" />
              {query ? <button onClick={() => setQuery('')} title="Очистить">✕</button> : null}
            </div>
          </div>
          <div className="t2-chips">
            {[['all', 'Все'], ['unread', 'Непрочитанные'], ['dm', 'Личные'], ['rooms', 'Комнаты']].map(([k, l]) => (
              <button key={k} className={`t2-chip${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
          <div className="t2-newbtns">
            <button className="t2-btn primary" onClick={() => setPicker(true)}>＋ Диалог</button>
            <button className="t2-btn" onClick={() => setRoomModal(true)}>＃ Комната</button>
          </div>

          <div className="t2-list t2-scroll">
            {results !== null ? (
              <>
                <div className="t2-section">Найдено: {results.length}</div>
                {results.length === 0 ? <div className="t2-empty">Ничего не найдено.<br />Попробуйте другое слово.</div> :
                  results.slice().reverse().map((m) => (
                    <button key={m.id} className="t2-item" onClick={() => jumpTo(m.roomId, m.id)}>
                      <Avatar name={m.username} size="sm" />
                      <div className="t2-item-main">
                        <div className="t2-item-row">
                          <span className="t2-item-title">{m.username}</span>
                          <span className="t2-item-time">{timeOf(m.createdAt)}</span>
                        </div>
                        <div className="t2-item-sub"><span className="t2-item-prev">#{m.roomId} · {m.text || '📷 Фото'}</span></div>
                      </div>
                    </button>
                  ))}
              </>
            ) : (
              <>
                <div className="t2-section">{filter === 'dm' ? 'Личные диалоги' : filter === 'rooms' ? 'Комнаты' : 'Диалоги и комнаты'}</div>
                {visibleRooms.length === 0 ? (
                  <div className="t2-empty">Здесь пока пусто.<br />Начните личный диалог кнопкой «＋ Диалог».</div>
                ) : visibleRooms.map((r) => (
                  <button key={r.roomId} className={`t2-item${r.roomId === currentRoom ? ' active' : ''}`} onClick={() => openRoom(r.roomId)}>
                    <Avatar name={r.title} live={r.type === 'dm' && online.includes(Number(r.peer?.id))} />
                    <div className="t2-item-main">
                      <div className="t2-item-row">
                        <span className="t2-item-title">{r.type === 'dm' ? '' : '# '}{r.title}</span>
                        <span className="t2-item-time">{r.lastMessage ? timeOf(r.lastMessage.createdAt) : ''}</span>
                      </div>
                      <div className="t2-item-sub">
                        <span className="t2-item-prev">{r.lastMessage ? r.lastMessage.preview : 'Нет сообщений'}</span>
                        {r.unreadCount > 0 ? <span className="t2-badge">{r.unreadCount > 99 ? '99+' : r.unreadCount}</span> : null}
                      </div>
                    </div>
                  </button>
                ))}
              </>
            )}
          </div>
        </aside>

        <main className="t2-chat">
          <PinnedBar
            items={pinned}
            canUnpin={canPin}
            onJump={(m) => jumpTo(m.roomId, m.id)}
            onUnpin={(m) => togglePin({ ...m, pinned: 1 })}
          />

          <div className="t2-msgs t2-scroll">
            {loadingMsgs ? <><div className="t2-skel" /><div className="t2-skel" /><div className="t2-skel" /></> : null}
            {!loadingMsgs && messages.length === 0 ? (
              <div className="t2-welcome">
                <div>
                  <h2>Начните разговор</h2>
                  <p>Текст, фото, любой файл или голосовое — зажмите 🎤, чтобы записать. Ссылки превращаются в карточки.</p>
                </div>
              </div>
            ) : null}
            {messages.map((m, i) => {
              const own = Number(m.userId) === Number(user.id);
              const prev = messages[i - 1];
              const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt);
              const link = previews && !m.deleted && URL_RE.exec(m.text || '');
              const seen = isDmRoom && Number(m.id) > 0 && Number(m.id) <= peerReadId;
              const skipText = m.text === '📷 Фото' || m.text === '🎤 Голосовое сообщение' || (m.fileUrl && m.text === `📎 ${m.fileName}`);
              return (
                <div key={m.id}>
                  {newDay ? <div className="t2-day">{dayOf(m.createdAt)}</div> : null}
                  <div id={`msg-${m.id}`} className={`t2-row${own ? ' own' : ''}${highlight === m.id ? ' hl' : ''}${m.pinned ? ' pinned' : ''}`}>
                    {!own ? <Avatar name={m.username} size="sm" /> : null}
                    <div className="t2-bubble">
                      {!own ? <div className="t2-author">{m.username}</div> : null}
                      {m.pinned && !m.deleted ? <div className="t2-pinmark">📌 закреплено</div> : null}
                      {m.deleted ? <div className="t2-deleted">Сообщение удалено</div> : editing === m.id ? (
                        <div className="t2-edit">
                          <textarea value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus />
                          <div>
                            <button className="t2-btn primary" onClick={saveEdit}>Сохранить</button>
                            <button className="t2-btn ghost" onClick={() => setEditing(null)}>Отмена</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {m.imageUrl ? <ChatImage src={m.imageUrl} onOpen={() => setLightbox(m.imageFullUrl || m.imageUrl)} /> : null}
                          {m.audioUrl ? <VoicePlayer src={m.audioUrl} duration={m.audioDuration} mine={own} /> : null}
                          {m.fileUrl || m.fileExpired ? (
                            /^(audio|video)\//i.test(m.fileMime || '') || m.fileExpired ? (
                              <MediaCard
                                url={m.fileUrl} name={m.fileName} size={m.fileSize} mime={m.fileMime}
                                expiresAt={m.expiresAt} keepFile={m.keepFile} expired={m.fileExpired}
                                mine={own} canKeep={own || isAdmin}
                                onKeep={(keep) => socketRef.current?.emit('keepFile', { id: m.id, keep })}
                                notify={notify}
                              />
                            ) : (
                              <FileCard url={m.fileUrl} name={m.fileName} size={m.fileSize} mime={m.fileMime} notify={notify} />
                            )
                          ) : null}
                          {m.text && !skipText ? <RichText text={m.text} /> : null}
                          {link ? <LinkCard url={link[0]} /> : null}
                        </>
                      )}
                      <div className="t2-meta">
                        {m.editedAt && !m.deleted ? <span>изменено</span> : null}
                        <span>{timeOf(m.createdAt)}</span>
                        {own ? (
                          <span className={`t2-ticks${seen ? ' seen' : ''}`}
                            title={m.failed ? 'Не отправлено' : m.pending ? 'Отправляется' : seen ? 'Прочитано' : 'Доставлено'}>
                            {m.failed ? '⚠️' : m.pending ? '🕓' : isDmRoom ? (seen ? '✓✓' : '✓') : '✓✓'}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {!m.deleted && !m.pending ? (
                      <div className="t2-actions">
                        {canPin ? (
                          <button className={`t2-act${m.pinned ? ' on' : ''}`} title={m.pinned ? 'Открепить' : 'Закрепить'} onClick={() => togglePin(m)}>📌</button>
                        ) : null}
                        {own ? (
                          <>
                            <button className="t2-act" title="Изменить" onClick={() => { setEditing(m.id); setEditText(skipText ? '' : m.text); }}>✏️</button>
                            <button className="t2-act" title="Копировать" onClick={() => { navigator.clipboard?.writeText(m.text || ''); notify('Скопировано'); }}>⧉</button>
                            <button className="t2-act danger" title="Удалить" onClick={() => removeMessage(m)}>🗑</button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          {typing.length ? (
            <div className="t2-typing">
              <b>{typing.join(', ')}</b> печатает<span className="t2-dots"><span /><span /><span /></span>
            </div>
          ) : null}

          <div className="t2-composer">
            {pending ? (
              <div className="t2-attach">
                <img src={pending.preview} alt="Прикреплённое фото" />
                <span>
                  {pending.width}×{pending.height} · {kb(pending.size)}
                  {pending.origSize ? ` · оригинал ${kb(pending.origSize)}` : ''}
                  {uploading && uploadPct > 0 ? ` · ${uploadPct}%` : ' · готово'}
                </span>
                <button className="t2-btn ghost" onClick={() => { if (pendingRef.current?.preview) URL.revokeObjectURL(pendingRef.current.preview); pendingRef.current = null; setPending(null); }} disabled={uploading}>Убрать</button>
              </div>
            ) : null}
            {fileAttach ? (
              <div className="t2-attach">
                <span className="t2-attach-ico" aria-hidden="true">📎</span>
                <span>{fileAttach.name} · {kb(fileAttach.size)}{uploading && uploadPct > 0 ? ` · ${uploadPct}%` : ' · готово'}</span>
                <button className="t2-btn ghost" onClick={() => { fileAttachRef.current = null; setFileAttach(null); }} disabled={uploading}>Убрать</button>
              </div>
            ) : null}
            {voiceAttach ? (
              <div className="t2-attach">
                <span className="t2-attach-ico" aria-hidden="true">🎤</span>
                <span>Голосовое · {durOf(voiceAttach.duration)} · {kb(voiceAttach.size)}{uploading && uploadPct > 0 ? ` · ${uploadPct}%` : ' · готово'}</span>
                <audio src={voiceAttach.preview} controls className="t2-attach-audio" />
                <button className="t2-btn ghost" onClick={() => { if (voiceAttachRef.current?.preview) URL.revokeObjectURL(voiceAttachRef.current.preview); voiceAttachRef.current = null; setVoiceAttach(null); }} disabled={uploading}>Убрать</button>
              </div>
            ) : null}
            {uploading && uploadPct > 0 ? <div className="t2-progress"><i style={{ width: `${uploadPct}%` }} /></div> : null}

            {recording ? (
              <VoiceRecorder onDone={onVoiceDone} onCancel={() => setRecording(false)} notify={notify} />
            ) : (
              <div className="t2-inputrow">
                <button className="t2-iconbtn" title="Прикрепить файл или фото" onClick={() => anyRef.current?.click()} disabled={uploading}>➕</button>
                <button className="t2-iconbtn" title="Снять камерой" onClick={openCamera} disabled={uploading}>📷</button>
                <textarea ref={taRef} className="t2-textarea t2-scroll" rows={1} value={text} onChange={onType}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                  onPaste={(e) => { const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type)); if (f) { e.preventDefault(); pickImage(f); } }}
                  placeholder={connected ? `Сообщение в ${isDmRoom ? title : '#' + currentRoom}…` : 'Подключение…'} />
                {!text.trim() && !hasAttach ? (
                  <button className="t2-mic" onClick={() => setRecording(true)} disabled={!connected || uploading} title="Записать голосовое">🎤</button>
                ) : (
                  <button className="t2-send" onClick={send} disabled={!canSend} title="Отправить">{uploading ? '…' : '➤'}</button>
                )}
              </div>
            )}
            <input ref={fileRef} className="t2-file" type="file" accept="image/*"
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; pickImage(f); }} />
            <input ref={camRef} className="t2-file" type="file" accept="image/*" capture="environment"
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; pickImage(f); }} />
            <input ref={anyRef} className="t2-file" type="file"
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; pickAnyFile(f); }} />
          </div>
        </main>
      </div>

      {drawer ? (
        <div className="t2-drawer">
          <header><h3>{isDmRoom ? 'Диалог' : 'Комната'}</h3>
            <button className="t2-iconbtn" onClick={() => setDrawer(false)}>✕</button></header>
          <div className="t2-scroll">
            <div className="t2-drawer-hero">
              <Avatar name={title} live={peerOnline} />
              <div><div className="t2-drawer-name">{title}</div>
                <div className="t2-drawer-note">{isDmRoom ? (peerOnline ? 'в сети' : 'не в сети') : 'общая комната'}</div></div>
            </div>
            <div className="t2-kv"><b>Сообщений загружено</b><span>{messages.length}</span></div>
            <div className="t2-kv"><b>Фото / файлы / голосовые</b><span>{media.length} / {files.length} / {voices.length}</span></div>
            <div className="t2-kv"><b>Закреплено</b><span>{pinned.length}</span></div>
            {isDmRoom ? <div className="t2-kv"><b>Прочитано собеседником до</b><span>#{peerReadId || '—'}</span></div> : null}

            <div className="t2-section">Фотографии</div>
            {media.length ? <div className="t2-media">{media.map((m) => (
              <img key={m.id} src={m.imageUrl} alt="" onClick={() => setLightbox(m.imageFullUrl || m.imageUrl)}
                onError={(e) => { e.currentTarget.style.opacity = '.25'; }} />))}</div>
              : <div className="t2-empty">Пока нет фото.</div>}

            {files.length ? (
              <>
                <div className="t2-section">Файлы</div>
                {files.map((m) => <FileCard key={m.id} url={m.fileUrl} name={m.fileName} size={m.fileSize} mime={m.fileMime} notify={notify} />)}
              </>
            ) : null}

            {voices.length ? (
              <>
                <div className="t2-section">Голосовые</div>
                {voices.map((m) => <VoicePlayer key={m.id} src={m.audioUrl} duration={m.audioDuration} />)}
              </>
            ) : null}

            <div className="t2-section">Переписка</div>
            <button className="t2-btn ghost" onClick={exportChat}>⬇ Сохранить в файл</button>

            {isAdmin && active?.type === 'room' ? (
              <>
                <div className="t2-section">Администрирование</div>
                <button className="t2-btn ghost" style={{ color: 'var(--rose)', borderColor: 'rgba(251,113,133,.45)' }} onClick={askDeleteRoom}>
                  🗑 Удалить комнату
                </button>
                <p className="t2-note">Удаление необратимо: стираются сообщения, счётчики прочтений и участники.</p>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="t2-modal" onClick={(e) => { if (e.target === e.currentTarget) closeDelete(); }}>
          <div className="t2-card">
            <header>
              <h3 style={{ color: 'var(--rose)' }}>Удалить комнату</h3>
              <button className="t2-iconbtn" onClick={closeDelete} disabled={deleting}>✕</button>
            </header>
            <div className="t2-card-pad">
              <div className="t2-danger-box">
                <div className="t2-danger-ico">🗑</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>#{deleteTarget.roomId}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink2)', marginTop: 2 }}>
                    загружено {deleteTarget.messages} сообщений · {deleteTarget.media} фото
                  </div>
                </div>
              </div>
              <p className="t2-note" style={{ color: 'var(--rose)' }}>Действие необратимо. Комната исчезнет у всех участников сразу.</p>
              <p className="t2-note">Для подтверждения введите имя комнаты:</p>
              <div className="t2-field">
                <span>#</span>
                <input autoFocus value={deleteWord} onChange={(e) => setDeleteWord(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && deleteReady) deleteRoom(); }}
                  placeholder={deleteTarget.roomId} disabled={deleting} autoComplete="off" spellCheck={false} />
                {deleteReady ? <span style={{ color: 'var(--grass)' }}>✓</span> : null}
              </div>
            </div>
            <footer>
              <button className="t2-btn" onClick={closeDelete} disabled={deleting}>Отмена</button>
              <button className="t2-btn" onClick={deleteRoom} disabled={!deleteReady}
                style={deleteReady ? { color: '#fff', borderColor: 'transparent', background: 'linear-gradient(135deg,var(--rose),var(--magenta))' } : undefined}>
                {deleting ? 'Удаляем…' : 'Удалить навсегда'}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {picker ? (
        <div className="t2-modal" onClick={(e) => { if (e.target === e.currentTarget) setPicker(false); }}>
          <div className="t2-card">
            <header><h3>Новый диалог</h3><button className="t2-iconbtn" onClick={() => setPicker(false)}>✕</button></header>
            <div className="t2-card-search">
              <div className="t2-field"><span>🔍</span>
                <input autoFocus value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Найти пользователя…" /></div>
            </div>
            <div className="t2-scroll">
              {users.filter((u) => u.id !== Number(user.id) && u.username.toLowerCase().includes(userQuery.toLowerCase())).map((u) => (
                <button key={u.id} className="t2-item" onClick={() => startDm(u.id)}>
                  <Avatar name={u.username} live={online.includes(Number(u.id))} />
                  <div className="t2-item-main"><div className="t2-item-title">{u.username}</div>
                    <div className="t2-item-sub"><span className="t2-item-prev">{online.includes(Number(u.id)) ? 'в сети' : 'не в сети'}</span></div></div>
                </button>
              ))}
              {users.length === 0 ? <div className="t2-empty">Загрузка списка…</div> : null}
            </div>
            <footer><button className="t2-btn ghost" onClick={() => setPicker(false)}>Закрыть</button></footer>
          </div>
        </div>
      ) : null}

      {roomModal ? (
        <div className="t2-modal" onClick={(e) => { if (e.target === e.currentTarget) setRoomModal(false); }}>
          <div className="t2-card">
            <header><h3>Новая комната</h3><button className="t2-iconbtn" onClick={() => setRoomModal(false)}>✕</button></header>
            <div className="t2-card-pad">
              <div className="t2-field"><span>#</span>
                <input autoFocus value={newRoom} onChange={(e) => setNewRoom(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') createRoom(); }} placeholder="family-photos" /></div>
              <p className="t2-note">Латиница, цифры и дефис. Комната открыта всем участникам чата.</p>
            </div>
            <footer><button className="t2-btn primary" onClick={createRoom}>Создать</button>
              <button className="t2-btn ghost" onClick={() => setRoomModal(false)}>Отмена</button></footer>
          </div>
        </div>
      ) : null}

      {lightbox ? <ImageViewer src={lightbox} onClose={() => setLightbox(null)} notify={notify} /> : null}

      <UpdatePrompt notify={notify} />

      {toast ? (
        <div className={`t2-toast${toast.kind === 'err' ? ' err' : ''}`}>
          <span>{toast.msg}</span>
          {toast.undo ? <button onClick={toast.undo}>Отменить</button> : null}
        </div>
      ) : null}

      {dragging ? <div className="t2-drop">Отпустите файл, чтобы прикрепить</div> : null}
    </div>
  );
}