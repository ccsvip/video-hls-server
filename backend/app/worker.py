"""arq worker：从 Redis 队列取转码任务执行。启动：arq app.worker.WorkerSettings"""
import asyncio
from pathlib import Path

from arq.connections import RedisSettings

from .config import settings
from .services.transcoder import transcode


async def transcode_task(ctx, video_id: str, src_path: str) -> str:
    await asyncio.to_thread(transcode, video_id, Path(src_path))
    return video_id


class WorkerSettings:
    functions = [transcode_task]
    redis_settings = RedisSettings.from_dsn(settings.redis_url or "redis://localhost:6379/0")
    max_jobs = settings.transcode_workers
    job_timeout = 6 * 3600
