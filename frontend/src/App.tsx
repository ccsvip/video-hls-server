import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { API_BASE, deleteVideo, healthz, listVideos, uploadVideo, type Video } from './api';

const STATUS_LABEL: Record<Video['status'], string> = {
  pending: '排队中', processing: '转码中', ready: '可播放', failed: '失败',
};
const STATUS_LABEL_EN: Record<Video['status'], string> = {
  pending: 'Queued', processing: 'Processing', ready: 'Ready', failed: 'Failed',
};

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
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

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

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError('');
    setUploadName(file.name);
    setUploadPct(0);
    try {
      const video = await uploadVideo(file, setUploadPct);
      setSelectedId(video.id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploadPct(null);
    }
  };

  const copyM3u8 = async () => {
    if (!selected?.m3u8_url) return;
    await navigator.clipboard.writeText(selected.m3u8_url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const remove = async (v: Video) => {
    if (!confirm(`删除「${v.filename}」及其切片？`)) return;
    await deleteVideo(v.id);
    if (selectedId === v.id) setSelectedId(null);
    refresh();
  };

  return (
    <div className="page">
      <header className="masthead">
        <div className="brand">Stream<em>Forge</em></div>
        <div className="masthead-meta">
          <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">API Docs</a>
          <span className="status-pill">
            <span className={`dot ${online ? 'on' : 'off'}`} aria-hidden />
            {online === null ? '连接中' : online ? 'API：Online' : 'API 未连接'}
          </span>
        </div>
      </header>

      <main>
        <section className="workbench">
          <section
            className={`upload-panel ${dragging ? 'dragging' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
          >
            <div className="dropzone">
              <input ref={fileRef} type="file" accept="video/*,.mkv,.flv,.ts" hidden
                     onChange={(e) => handleFiles(e.target.files)} />
              <span className="upload-icon" aria-hidden>⇪</span>
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()}
                      disabled={uploadPct !== null}>
                {uploadPct !== null ? `上传中 ${uploadPct}%` : '上传视频 · Select video to upload'}
              </button>
              <span className="dropzone-hint">拖拽视频文件到此处，或点击选择</span>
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
                  <button className="btn btn-copy" onClick={copyM3u8}>{copied ? '已复制' : '复制 m3u8'}</button>
                </>
              ) : (
                <code className="stream-placeholder">选择一个可播放的视频后，这里会显示 m3u8 地址</code>
              )}
            </div>
          </div>
        </section>

        <section className="library">
          <div className="library-head">
            <h2>视频库 · Video Library</h2>
            <span className="library-count">{videos.length} ITEMS</span>
          </div>
          {videos.length === 0 ? (
            <p className="muted">{online === false ? `连不上后端 API（${API_BASE}），请确认后端已启动。` : '还没有视频，上传第一个吧。'}</p>
          ) : (
            <ul className="library-grid">
              {videos.map((v) => (
                <li key={v.id} className={`video-card ${v.id === selectedId ? 'active' : ''}`}>
                  <button className="card-main" onClick={() => setSelectedId(v.id)}>
                    <span className="row-name">{v.filename}</span>
                    <span className="row-meta">{fmtSize(v.size_bytes)} · {fmtDuration(v.duration_seconds)}</span>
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
    </div>
  );
}
