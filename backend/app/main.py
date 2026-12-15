"""StreamForge 后端：上传视频 -> HLS (m3u8) 视频流服务（纯 RESTful API，前端独立部署）。

异步流程：POST /api/v1/videos 上传落盘后立即 201 返回视频资源
（status=pending），转码任务入 Redis 队列（arq worker 执行）；
无 Redis 时降级进程内线程池。进度：GET 资源轮询或 SSE events。
完成后 GET /api/v1/videos/{id}/stream 拿 m3u8 地址。
"""
import asyncio
import json
from pathlib import Path

from fastapi import FastAPI, File, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import store
from .config import settings
from .services import transcoder

app = FastAPI(
    title=settings.app_name,
    description="上传视频，异步转码切片，输出 HLS m3u8 视频流地址。RESTful API，文档见 /docs。",
    version="1.0.0",
)
# 前后端分离：前端独立部署，跨域来源走 .env 的 CORS_ORIGINS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Location"],
)


# ---------- 统一错误响应：{"error": {"code": ..., "message": ...}} ----------
@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_: Request, exc: StarletteHTTPException):
    return JSONResponse(status_code=exc.status_code,
                        content={"error": {"code": exc.status_code, "message": str(exc.detail)}})


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422,
                        content={"error": {"code": 422, "message": "参数校验失败",
                                           "details": exc.errors()}})


@app.on_event("startup")
def _startup() -> None:
    store.load()
    app.mount("/streams", StaticFiles(directory=settings.streams_dir), name="streams")


def _public(video: dict, request: Request) -> dict:
    base = settings.public_base_url or str(request.base_url).rstrip("/")
    out = dict(video)
    out["m3u8_url"] = (f"{base}/streams/{video['id']}/index.m3u8"
                       if video["status"] == "ready" else None)
    out["play_url"] = (f"{settings.frontend_base_url}/?v={video['id']}"
                       if settings.frontend_base_url else None)
    return out


def _get_or_404(video_id: str) -> dict:
    video = store.get(video_id)
    if not video:
        raise StarletteHTTPException(404, "视频不存在")
    return video


@app.get("/healthz", tags=["system"], summary="健康检查")
def healthz():
    return {"status": "ok", "app": settings.app_name, "redis": store.using_redis()}


@app.post("/api/v1/videos", status_code=201, tags=["videos"],
          summary="上传视频并创建转码任务（异步）")
async def create_video(request: Request, file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower().lstrip(".")
    if ext not in settings.allowed_extensions:
        raise StarletteHTTPException(
            415, f"不支持的格式 .{ext}，允许: {sorted(settings.allowed_extensions)}")
    video = store.create(file.filename or f"video.{ext}", 0)
    dest = settings.uploads_dir / f"{video['id']}.{ext}"
    size = 0
    limit = settings.max_upload_mb * 1024 * 1024
    try:
        with dest.open("wb") as fh:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise StarletteHTTPException(413, f"文件超过上限 {settings.max_upload_mb}MB")
                fh.write(chunk)
    except StarletteHTTPException:
        dest.unlink(missing_ok=True)
        store.delete(video["id"])
        raise
    store.update(video["id"], size_bytes=size)
    await _enqueue(video["id"], dest)
    body = _public(store.get(video["id"]), request)
    return JSONResponse(status_code=201, content=body,
                        headers={"Location": f"/api/v1/videos/{video['id']}"})


_arq_pool = None


async def _enqueue(video_id: str, dest: Path) -> None:
    """优先入 Redis/arq 队列；Redis 不可用时降级线程池。"""
    global _arq_pool
    if settings.redis_url:
        try:
            if _arq_pool is None:
                from arq import create_pool
                from arq.connections import RedisSettings
                _arq_pool = await create_pool(RedisSettings.from_dsn(settings.redis_url))
            await _arq_pool.enqueue_job("transcode_task", video_id, str(dest))
            return
        except Exception:
            _arq_pool = None
    transcoder.submit_local(video_id, dest)


@app.get("/api/v1/videos", tags=["videos"], summary="视频列表（分页）")
def list_videos(request: Request,
                page: int = Query(1, ge=1),
                page_size: int = Query(20, ge=1, le=100)):
    videos = store.list_all()
    total = len(videos)
    start = (page - 1) * page_size
    items = [_public(v, request) for v in videos[start:start + page_size]]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@app.get("/api/v1/videos/{video_id}", tags=["videos"], summary="查询视频与转码状态")
def get_video(video_id: str, request: Request):
    return _public(_get_or_404(video_id), request)


@app.get("/api/v1/videos/{video_id}/stream", tags=["videos"],
         summary="获取播放流地址（m3u8）")
def get_stream(video_id: str, request: Request):
    video = _get_or_404(video_id)
    if video["status"] != "ready":
        raise StarletteHTTPException(409, f"视频尚未就绪，当前状态: {video['status']}")
    base = settings.public_base_url or str(request.base_url).rstrip("/")
    return {"video_id": video_id, "status": "ready",
            "m3u8_url": f"{base}/streams/{video_id}/index.m3u8",
            "play_url": (f"{settings.frontend_base_url}/?v={video_id}"
                         if settings.frontend_base_url else None)}


@app.get("/api/v1/videos/{video_id}/events", tags=["videos"],
         summary="SSE 转码进度推送")
async def video_events(video_id: str, request: Request):
    _get_or_404(video_id)

    async def gen():
        last = None
        while True:
            video = store.get(video_id)
            if video is None:
                break
            payload = _public(video, request)
            key = (payload["status"], payload.get("progress"))
            if key != last:
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                last = key
            if payload["status"] in ("ready", "failed"):
                break
            await asyncio.sleep(1)

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.delete("/api/v1/videos/{video_id}", status_code=204, tags=["videos"],
            summary="删除视频及其切片")
def delete_video(video_id: str):
    _get_or_404(video_id)
    store.delete(video_id)
    transcoder.cleanup(video_id)
    return Response(status_code=204)

