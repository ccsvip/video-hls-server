"""视频元数据/状态存储。

有 Redis（REDIS_URL）时状态存 Redis Hash，API 与 worker 跨进程共享；
无 Redis 时降级为本地 JSON 文件 + 线程锁（单进程开发用）。
"""
import json
import threading
import uuid
from datetime import datetime, timezone

from .config import settings

_lock = threading.Lock()
_videos: dict[str, dict] = {}
_redis = None


def _get_redis():
    global _redis
    if _redis is None and settings.redis_url:
        try:
            import redis as redis_lib
            client = redis_lib.Redis.from_url(settings.redis_url, decode_responses=True,
                                              socket_connect_timeout=2)
            client.ping()
            _redis = client
        except Exception:
            _redis = False  # 不可用，降级 JSON
    return _redis or None


def using_redis() -> bool:
    return _get_redis() is not None


def _coerce(v: dict) -> dict:
    for k in ("size_bytes",):
        v[k] = int(v.get(k) or 0)
    for k in ("duration_seconds", "progress"):
        v[k] = float(v[k]) if v.get(k) not in (None, "", "None") else None
    if v.get("error") in ("", "None"):
        v["error"] = None
    return v


def _save_json() -> None:
    tmp = settings.meta_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(list(_videos.values()), ensure_ascii=False, indent=2))
    tmp.replace(settings.meta_file)


def load() -> None:
    settings.ensure_dirs()
    if using_redis():
        return
    if settings.meta_file.exists():
        try:
            for v in json.loads(settings.meta_file.read_text()):
                if v.get("status") in ("pending", "processing"):
                    v["status"] = "failed"
                    v["error"] = "服务重启，转码中断，请重新上传"
                _videos[v["id"]] = v
        except (json.JSONDecodeError, KeyError):
            pass


def create(filename: str, size: int) -> dict:
    video = {
        "id": uuid.uuid4().hex[:12],
        "filename": filename,
        "size_bytes": size,
        "status": "pending",  # pending | processing | ready | failed
        "progress": 0,
        "error": None,
        "duration_seconds": None,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    r = _get_redis()
    if r:
        r.hset(f"sf:video:{video['id']}", mapping={k: "" if v is None else v for k, v in video.items()})
        r.sadd("sf:videos", video["id"])
    else:
        with _lock:
            _videos[video["id"]] = video
            _save_json()
    return video


def update(video_id: str, **fields) -> None:
    r = _get_redis()
    if r:
        r.hset(f"sf:video:{video_id}",
               mapping={k: "" if v is None else v for k, v in fields.items()})
    else:
        with _lock:
            if video_id in _videos:
                _videos[video_id].update(fields)
                _save_json()


def get(video_id: str) -> dict | None:
    r = _get_redis()
    if r:
        data = r.hgetall(f"sf:video:{video_id}")
        return _coerce(data) if data else None
    return _videos.get(video_id)


def list_all() -> list[dict]:
    r = _get_redis()
    if r:
        videos = [get(vid) for vid in r.smembers("sf:videos")]
        videos = [v for v in videos if v]
    else:
        videos = list(_videos.values())
    return sorted(videos, key=lambda v: v["created_at"], reverse=True)


def delete(video_id: str) -> dict | None:
    video = get(video_id)
    if not video:
        return None
    r = _get_redis()
    if r:
        r.delete(f"sf:video:{video_id}")
        r.srem("sf:videos", video_id)
    else:
        with _lock:
            _videos.pop(video_id, None)
            _save_json()
    return video
