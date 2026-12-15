"""ffmpeg 切片 HLS：转 H.264/AAC + .m3u8 + .ts 分片，带进度上报。

执行方式：有 Redis 时由 arq worker 进程执行（见 app/worker.py）；
无 Redis 时降级为 API 进程内线程池。
"""
import json
import re
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .. import store
from ..config import settings

_pool = ThreadPoolExecutor(max_workers=settings.transcode_workers)
_TIME_RE = re.compile(r"out_time_ms=(\d+)")


def probe_duration(path: Path) -> float | None:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", str(path)],
            capture_output=True, text=True, timeout=60,
        )
        return float(json.loads(out.stdout)["format"]["duration"])
    except Exception:
        return None


def transcode(video_id: str, src: Path) -> None:
    """同步执行转码（在 worker/线程池中调用），进度写入状态存储。"""
    duration = probe_duration(src)
    store.update(video_id, status="processing", error=None, progress=0,
                 duration_seconds=duration)
    out_dir = settings.streams_dir / video_id
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-i", str(src),
        "-c:v", "libx264", "-preset", settings.ffmpeg_preset,
        "-crf", str(settings.video_crf),
        "-c:a", "aac", "-b:a", "128k",
        # 强制关键帧对齐切片时长，否则分片会被关键帧间隔拉长
        "-force_key_frames", f"expr:gte(t,n_forced*{settings.hls_segment_seconds})",
        "-sc_threshold", "0",
        "-hls_time", str(settings.hls_segment_seconds),
        "-hls_playlist_type", "vod",
        "-hls_segment_filename", str(out_dir / "seg_%04d.ts"),
        "-progress", "pipe:1", "-nostats",
        str(out_dir / "index.m3u8"),
    ]
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        last_write = 0.0
        assert proc.stdout is not None
        for line in proc.stdout:
            m = _TIME_RE.search(line)
            if m and duration:
                pct = min(99.0, int(m.group(1)) / 1e6 / duration * 100)
                if time.time() - last_write > 1:  # 进度最多每秒写一次
                    store.update(video_id, progress=round(pct, 1))
                    last_write = time.time()
        proc.wait(timeout=6 * 3600)
        if proc.returncode != 0 or not (out_dir / "index.m3u8").exists():
            tail = (proc.stderr.read() if proc.stderr else "")[-500:]
            store.update(video_id, status="failed", error=f"ffmpeg 失败: {tail}")
            return
        store.update(video_id, status="ready", progress=100)
    except Exception as exc:  # noqa: BLE001
        store.update(video_id, status="failed", error=str(exc))


def submit_local(video_id: str, src: Path) -> None:
    """无 Redis 时的降级：进程内线程池。"""
    _pool.submit(transcode, video_id, src)


def cleanup(video_id: str) -> None:
    shutil.rmtree(settings.streams_dir / video_id, ignore_errors=True)
    for f in settings.uploads_dir.glob(f"{video_id}.*"):
        f.unlink(missing_ok=True)
