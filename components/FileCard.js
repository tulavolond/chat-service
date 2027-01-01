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

export default function FileCard({ url, name, size, mime }) {
  const safeName = String(name || 'file.bin');
  const hit = ICONS.find(([re]) => re.test(safeName));
  const icon = hit ? hit[1] : '📎';
  const tag = hit ? hit[2] : (safeName.split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
  return (
    <a className="t2-filecard" href={url} download={safeName} title={`Скачать ${safeName}`}>
      <span className="t2-filecard-ico" aria-hidden="true">{icon}</span>
      <span className="t2-filecard-body">
        <span className="t2-filecard-name">{safeName}</span>
        <span className="t2-filecard-meta">{tag} · {fmt(size)}</span>
      </span>
      <span className="t2-filecard-dl" aria-hidden="true">⬇</span>
    </a>
  );
}