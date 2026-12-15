"""全部配置走环境变量（.env），代码不硬编码。"""
import os
from pathlib import Path


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


class Settings:
    app_name: str = os.getenv("APP_NAME", "StreamForge")
    host: str = os.getenv("HOST", "0.0.0.0")
    port: int = _int("PORT", 8000)
    # 数据根目录：uploads/ 原始文件，streams/ HLS 切片，videos.json 元数据
    data_dir: Path = Path(os.getenv("DATA_DIR", "./data")).resolve()
    hls_segment_seconds: int = _int("HLS_SEGMENT_SECONDS", 6)
    max_upload_mb: int = _int("MAX_UPLOAD_MB", 2048)
    # 对外访问基址，如 https://video.example.com；留空则用请求 Host 拼 m3u8 地址
    public_base_url: str = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
    ffmpeg_preset: str = os.getenv("FFMPEG_PRESET", "veryfast")
    video_crf: int = _int("VIDEO_CRF", 23)
    allowed_extensions: set = {
        e.strip().lower().lstrip(".")
        for e in os.getenv("ALLOWED_EXTENSIONS", "mp4,mkv,mov,webm,avi,flv,ts,m4v").split(",")
        if e.strip()
    }
    transcode_workers: int = _int("TRANSCODE_WORKERS", 2)
    # Redis：arq 任务队列 broker + 状态存储；留空则降级进程内线程池 + JSON
    redis_url: str = os.getenv("REDIS_URL", "")
    # 前后端分离：允许跨域的前端来源（逗号分隔，* 表示全部）
    cors_origins: list = [o.strip() for o in os.getenv(
        "CORS_ORIGINS", "http://localhost:8080,http://localhost:5173").split(",") if o.strip()]
    # 前端页面基址，用于拼 play_url；留空则 play_url 为空
    frontend_base_url: str = os.getenv("FRONTEND_BASE_URL", "").rstrip("/")

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def streams_dir(self) -> Path:
        return self.data_dir / "streams"

    @property
    def meta_file(self) -> Path:
        return self.data_dir / "videos.json"

    def ensure_dirs(self) -> None:
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.streams_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
