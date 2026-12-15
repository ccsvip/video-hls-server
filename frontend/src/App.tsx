import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { API_BASE, deleteVideo, healthz, listVideos, uploadVideo, type Video } from './api';

const STATUS_LABEL: Record<Video['status'], string> = {
  pending: '排队中', processing: '转码中', ready: '可播放', failed: '失败',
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
        <p className="stage-title">把视频拖进来，拿到一条能播的流</p>
        <p className="stage-sub">上传后异步转码切片，完成后生成 HLS m3u8 地址，可在任意播放器中使用。</p>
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
          <span className={`dot ${online ? 'on' : 'off'}`} aria-hidden />
          {online === null ? '连接中' : online ? 'API 在线' : 'API 未连接'}
          <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">接口文档</a>
        </div>
      </header>

      <main>
        <section className="hero">
          <h1>上传视频，<br />输出一条 m3u8 流。</h1>
          <p>FastAPI 异步转码，Redis 队列调度，ffmpeg 切片。前端只通过 REST API 与后端通信。</p>
        </section>

        <Player video={selected} />

        {selected?.status === 'ready' && (
          <div className="stream-row">
            <code>{selected.m3u8_url}</code>
            <button className="btn" onClick={copyM3u8}>{copied ? '已复制' : '复制 m3u8'}</button>
          </div>
        )}

        <section
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
        >
          <input ref={fileRef} type="file" accept="video/*,.mkv,.flv,.ts" hidden
                 onChange={(e) => handleFiles(e.target.files)} />
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}
                  disabled={uploadPct !== null}>
            {uploadPct !== null ? `上传中 ${uploadPct}%` : '选择视频上传'}
          </button>
          <span>或把文件拖到这里 · 支持 mp4 / mkv / mov / webm 等</span>
          {uploadPct !== null && (
            <div className="bar" role="progressbar" aria-valuenow={uploadPct} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${uploadPct}%` }} />
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </section>

        <section className="library">
          <h2>视频库</h2>
          {videos.length === 0 ? (
            <p className="muted">{online === false ? `连不上后端 API（${API_BASE}），请确认后端已启动。` : '还没有视频，上传第一个吧。'}</p>
          ) : (
            <ul>
              {videos.map((v) => (
                <li key={v.id} className={v.id === selectedId ? 'active' : ''}>
                  <button className="row-main" onClick={() => setSelectedId(v.id)}>
                    <span className="row-name">{v.filename}</span>
                    <span className="row-meta">
                      {fmtSize(v.size_bytes)} · {fmtDuration(v.duration_seconds)} · {STATUS_LABEL[v.status]}
                      {v.status === 'processing' && ` ${Math.round(v.progress || 0)}%`}
                    </span>
                    {(v.status === 'pending' || v.status === 'processing') && (
                      <span className="bar bar-sm"><span style={{ width: `${v.progress || 0}%` }} /></span>
                    )}
                  </button>
                  <button className="btn btn-ghost" onClick={() => remove(v)} aria-label={`删除 ${v.filename}`}>删除</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer>StreamForge · 前后端分离：React 前端 + FastAPI REST API + Redis/arq + ffmpeg</footer>
    </div>
  );
}
