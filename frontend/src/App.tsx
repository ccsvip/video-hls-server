import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { API_BASE, deleteVideo, healthz, listVideos, uploadVideo, type Video } from './api';

const STATUS_LABEL: Record<Video['status'], string> = {
  pending: '排队中', processing: '转码中', ready: '可播放', failed: '失败',
};
const STATUS_LABEL_EN: Record<Video['status'], string> = {
  pending: 'Queued', processing: 'Processing', ready: 'Ready', failed: 'Failed',
};

type StatusFilter = 'all' | Video['status'];
type SortKey = 'newest' | 'oldest' | 'name' | 'size' | 'duration';

const FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'ready', label: '可播放' },
  { key: 'processing', label: '转码中' },
  { key: 'pending', label: '排队中' },
  { key: 'failed', label: '失败' },
];

function fmtSize(n: number) {
  if (!n) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
function fmtDuration(s?: number | null) {
  if (!s) return '—';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
function fmtDate(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Player({ video }: { video: Video | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !video?.m3u8_url) return;
    if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = video.m3u8_url;
      return () => { el.removeAttribute('src'); };
    }
    if (Hls.isSupported()) {
      const hls = new Hls();
      hls.loadSource(video.m3u8_url);
      hls.attachMedia(el);
      return () => hls.destroy();
    }
  }, [video?.id, video?.m3u8_url]);

  if (!video) {
    return (
      <div className="stage stage-empty">
        <span className="play-badge" aria-hidden>▶</span>
        <p className="stage-title">Drop a video in, get a playable stream</p>
        <p className="stage-sub">异步转码为自适应 HLS m3u8 流，即时预览与分享</p>
      </div>
    );
  }
  if (video.status !== 'ready') {
    return (
      <div className="stage stage-empty">
        <p className="stage-title">{video.filename}</p>
        <p className="stage-sub">
          {video.status === 'failed' ? (video.error || '转码失败') : `${STATUS_LABEL[video.status]}，进度 ${Math.round(video.progress || 0)}%`}
        </p>
        {video.status !== 'failed' && (
          <div className="bar" role="progressbar" aria-valuenow={Math.round(video.progress || 0)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${video.progress || 0}%` }} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="stage">
      <video ref={ref} controls playsInline poster="" aria-label={video.filename} />
    </div>
  );
}

export default function App() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => new URLSearchParams(location.search).get('v'));
  const [dragging, setDragging] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [error, setError] = useState('');
  const [online, setOnline] = useState<boolean | null>(null);
  const [copied, setCopied] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortKey>('newest');
  const fileRef = useRef<HTMLInputElement>(null);
  const dragCount = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await listVideos();
      setVideos(data.items);
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, []);

  useEffect(() => { refresh(); healthz().then(() => setOnline(true)).catch(() => setOnline(false)); }, [refresh]);

  const busy = videos.some((v) => v.status === 'pending' || v.status === 'processing');
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [busy, refresh]);

  const selected = videos.find((v) => v.id === selectedId) || null;

  const handleFiles = useCallback(async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError('');
    setUploadName(file.name);
    setUploadPct(0);
    try {
      const video = await uploadVideo(file, setUploadPct);
      setSelectedId(video.id);
      await refresh();
      showToast(`「${file.name}」上传完成，正在转码`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploadPct(null);
    }
  }, [refresh, showToast]);

  // 全页拖拽：拖到窗口任意位置都能上传，计数器防止子元素进出闪烁
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const onEnter = (e: DragEvent) => { if (hasFiles(e)) { dragCount.current += 1; setDragging(true); } };
    const onLeave = (e: DragEvent) => { if (hasFiles(e)) { dragCount.current -= 1; if (dragCount.current <= 0) setDragging(false); } };
    const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCount.current = 0;
      setDragging(false);
      handleFiles(e.dataTransfer?.files || null);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleFiles]);

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    showToast(`${label}已复制`);
    setTimeout(() => setCopied(''), 1600);
  };

  const remove = async (v: Video) => {
    if (!confirm(`删除「${v.filename}」及其切片？`)) return;
    await deleteVideo(v.id);
    if (selectedId === v.id) setSelectedId(null);
    await refresh();
    showToast(`「${v.filename}」已删除`);
  };

  const stats = useMemo(() => ({
    total: videos.length,
    ready: videos.filter((v) => v.status === 'ready').length,
    size: videos.reduce((sum, v) => sum + (v.size_bytes || 0), 0),
  }), [videos]);

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: videos.length, ready: 0, processing: 0, pending: 0, failed: 0 };
    for (const v of videos) c[v.status] += 1;
    return c;
  }, [videos]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = videos.filter((v) =>
      (filter === 'all' || v.status === filter) &&
      (!q || v.filename.toLowerCase().includes(q)));
    const by: Record<SortKey, (a: Video, b: Video) => number> = {
      newest: (a, b) => (b.created_at || '').localeCompare(a.created_at || ''),
      oldest: (a, b) => (a.created_at || '').localeCompare(b.created_at || ''),
      name: (a, b) => a.filename.localeCompare(b.filename),
      size: (a, b) => (b.size_bytes || 0) - (a.size_bytes || 0),
      duration: (a, b) => (b.duration_seconds || 0) - (a.duration_seconds || 0),
    };
    return [...list].sort(by[sort]);
  }, [videos, query, filter, sort]);

  const filtering = query.trim() !== '' || filter !== 'all';

  return (
    <div className="page">
      {dragging && (
        <div className="drop-overlay" aria-hidden>
          <p>松开鼠标，开始上传</p>
          <span>文件会直接进入转码队列</span>
        </div>
      )}

      <header className="masthead">
        <div className="brand">Stream<em>Forge</em></div>
        <div className="masthead-meta">
          <span className="masthead-stats">
            共 {stats.total} 个视频 · 可播放 {stats.ready} · {fmtSize(stats.size)}
          </span>
          <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">API Docs</a>
          <span className="status-pill">
            <span className={`dot ${online ? 'on' : 'off'}`} aria-hidden />
            {online === null ? '连接中' : online ? 'API：Online' : 'API 未连接'}
          </span>
        </div>
      </header>

      <main>
        <section className="workbench">
          <section className={`upload-panel ${dragging ? 'dragging' : ''}`}>
            <div className="dropzone">
              <input ref={fileRef} type="file" accept="video/*,.mkv,.flv,.ts" hidden
                     onChange={(e) => handleFiles(e.target.files)} />
              <span className="upload-icon" aria-hidden>⇪</span>
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()}
                      disabled={uploadPct !== null}>
                {uploadPct !== null ? `上传中 ${uploadPct}%` : '上传视频 · Select video to upload'}
              </button>
              <span className="dropzone-hint">拖拽视频文件到页面任意位置，或点击选择</span>
              <span className="dropzone-formats">mp4&nbsp;&nbsp;/&nbsp;&nbsp;mkv&nbsp;&nbsp;/&nbsp;&nbsp;mov&nbsp;&nbsp;/&nbsp;&nbsp;webm</span>
            </div>
            {uploadPct !== null && (
              <div className="upload-progress">
                <div className="upload-progress-meta">
                  <span className="upload-progress-name">{uploadName} · {uploadPct}%</span>
                  <span className="upload-progress-state">Uploading</span>
                </div>
                <div className="bar bar-wide" role="progressbar" aria-valuenow={uploadPct} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${uploadPct}%` }} />
                </div>
              </div>
            )}
            {error && <p className="error" role="alert">{error}</p>}
          </section>

          <div className="player-panel">
            <Player video={selected} />
            <div className="stream-row">
              <svg className="stream-link-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
              {selected?.status === 'ready' && selected.m3u8_url ? (
                <>
                  <code>{selected.m3u8_url}</code>
                  <button className="btn btn-copy" onClick={() => copyText(selected.m3u8_url!, 'm3u8 地址')}>{copied === 'm3u8 地址' ? '已复制' : '复制 m3u8'}</button>
                </>
              ) : (
                <code className="stream-placeholder">选择一个可播放的视频后，这里会显示 m3u8 地址</code>
              )}
            </div>
            {selected && (
              <div className="selected-meta">
                <div className="selected-meta-text">
                  <span className="selected-name" title={selected.filename}>{selected.filename}</span>
                  <span className="selected-sub">
                    {fmtSize(selected.size_bytes)} · {fmtDuration(selected.duration_seconds)} · {STATUS_LABEL[selected.status]}
                    {selected.created_at && ` · 上传于 ${fmtDate(selected.created_at)}`}
                  </span>
                </div>
                <div className="selected-actions">
                  {selected.play_url && (
                    <button className="btn" onClick={() => copyText(selected.play_url!, '播放链接')}>{copied === '播放链接' ? '已复制' : '复制播放链接'}</button>
                  )}
                  <button className="btn btn-danger-ghost" onClick={() => remove(selected)}>删除</button>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="library">
          <div className="library-head">
            <h2>视频库 · Video Library</h2>
            <span className="library-count">
              {filtering ? `${visible.length} / ${videos.length} ITEMS` : `${videos.length} ITEMS`}
            </span>
          </div>

          <div className="library-toolbar">
            <div className="filter-chips" role="group" aria-label="按状态筛选">
              {FILTERS.map((f) => (
                <button key={f.key}
                        className={`filter-chip ${filter === f.key ? 'active' : ''}`}
                        onClick={() => setFilter(f.key)}
                        aria-pressed={filter === f.key}>
                  {f.label}<span className="filter-chip-count">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <div className="toolbar-right">
              <input className="search-input" type="search" placeholder="搜索文件名"
                     value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜索文件名" />
              <select className="sort-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="排序方式">
                <option value="newest">最新优先</option>
                <option value="oldest">最早优先</option>
                <option value="name">按名称</option>
                <option value="size">按大小</option>
                <option value="duration">按时长</option>
              </select>
            </div>
          </div>

          {videos.length === 0 ? (
            <p className="muted">{online === false ? `连不上后端 API（${API_BASE}），请确认后端已启动。` : '还没有视频，上传第一个吧。'}</p>
          ) : visible.length === 0 ? (
            <div className="library-empty">
              <p className="muted">没有符合当前筛选的视频。</p>
              <button className="btn" onClick={() => { setQuery(''); setFilter('all'); }}>清除筛选</button>
            </div>
          ) : (
            <ul className="library-grid">
              {visible.map((v) => (
                <li key={v.id} className={`video-card ${v.id === selectedId ? 'active' : ''}`}>
                  <button className="card-main" onClick={() => setSelectedId(v.id)}>
                    <span className="row-name" title={v.filename}>{v.filename}</span>
                    <span className="row-meta">{fmtSize(v.size_bytes)} · {fmtDuration(v.duration_seconds)}</span>
                    {v.created_at && <span className="row-date">{fmtDate(v.created_at)}</span>}
                    {(v.status === 'pending' || v.status === 'processing') && (
                      <span className="bar bar-wide bar-card"><span style={{ width: `${v.progress || 0}%` }} /></span>
                    )}
                  </button>
                  <div className="card-foot">
                    <span className={`chip chip-${v.status}`}>
                      <span className="chip-dot" aria-hidden />
                      {STATUS_LABEL[v.status]} ({STATUS_LABEL_EN[v.status]})
                      {v.status === 'processing' && ` ${Math.round(v.progress || 0)}%`}
                    </span>
                    <button className="btn-delete" onClick={() => remove(v)} aria-label={`删除 ${v.filename}`}>删除</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer>
        <span>React + FastAPI + Redis + ffmpeg</span>
        <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">API Docs</a>
      </footer>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
