// 只通过 REST API 与后端通信；基址来自运行时注入或构建期环境变量。
declare global {
  interface Window {
    __CONFIG__?: { API_BASE_URL?: string };
  }
}

// 基址为空表示同源：由前端 nginx（或 vite dev 代理）把 /api、/streams 转发给后端，
// 这样局域网内用前端所在机器的 IP 打开页面即可完整使用，不再写死 localhost。
export const API_BASE =
  (window.__CONFIG__?.API_BASE_URL || import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export type VideoStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface Video {
  id: string;
  filename: string;
  size_bytes: number;
  status: VideoStatus;
  progress?: number;
  duration_seconds?: number | null;
  error?: string | null;
  created_at?: string;
  m3u8_url: string | null;
  play_url: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let message = `请求失败（${res.status}）`;
    try {
      const body = await res.json();
      message = body?.error?.message || message;
    } catch { /* keep default */ }
    throw new Error(message);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const listVideos = (page = 1, pageSize = 50) =>
  request<{ items: Video[]; total: number }>(`/api/v1/videos?page=${page}&page_size=${pageSize}`);

export const getVideo = (id: string) => request<Video>(`/api/v1/videos/${id}`);

export const deleteVideo = (id: string) =>
  request<void>(`/api/v1/videos/${id}`, { method: 'DELETE' });

export const healthz = () => request<{ status: string; redis: boolean }>('/healthz');

/** 带上传进度的上传（XMLHttpRequest 才能拿到 upload progress）。 */
export function uploadVideo(file: File, onProgress: (pct: number) => void): Promise<Video> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/v1/videos`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText);
        if (xhr.status === 201) resolve(body as Video);
        else reject(new Error(body?.error?.message || `上传失败（${xhr.status}）`));
      } catch {
        reject(new Error(`上传失败（${xhr.status}）`));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误，无法连接后端 API'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
