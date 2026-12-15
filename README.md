# StreamForge

上传视频，异步转码切片，输出一条 **HLS m3u8 视频流地址**。前后端分离架构。

- **前端**：React + Vite + TypeScript 独立应用（`frontend/`），拖拽上传、视频库、hls.js 播放；只通过 REST API 与后端通信
- **后端**：Python + FastAPI 纯 RESTful API（`backend/`，OpenAPI 文档 `/docs`），不托管任何前端页面
- **异步**：Redis + arq 任务队列，转码不阻塞上传；SSE 实时进度
- **转码**：ffmpeg 转 H.264/AAC 并切 `.m3u8` + `.ts` 分片
- **部署**：Docker Compose 一键起四服务（frontend + api + worker + redis），配置全走 `.env`

## 快速开始（Docker）

```bash
cp .env.example .env
docker compose up -d --build
```

打开 http://localhost:8080 上传视频，转码完成后复制 m3u8 地址即可在任意 HLS 播放器播放。
后端 API 在 http://localhost:8000，接口文档 http://localhost:8000/docs 。

## 目录结构

```
video-hls-server/
├── README.md / DESIGN.md      # 说明与设计规范
├── docker-compose.yml         # frontend + api + worker + redis
├── .env.example               # 全部配置项
├── frontend/                  # 前端独立应用（React + Vite + TS）
│   ├── package.json
│   ├── vite.config.ts / tsconfig.json
│   ├── Dockerfile             # 多阶段构建 + nginx 托管
│   ├── nginx.conf             # SPA 回退 + config.js 不缓存
│   └── src/
│       ├── App.tsx            # 上传 / 视频库 / 播放器页面
│       ├── api.ts             # REST API 客户端（基址来自环境变量）
│       └── styles.css
├── backend/                   # 后端纯 API（FastAPI）
│   ├── Dockerfile             # api/worker 共用镜像（含 ffmpeg，非 root）
│   ├── requirements.txt
│   └── app/
│       ├── main.py            # RESTful 路由 + CORS
│       ├── config.py          # .env 配置读取
│       ├── store.py           # 状态存储（Redis / JSON 降级）
│       ├── worker.py          # arq worker 入口
│       └── services/
│           └── transcoder.py  # ffmpeg HLS 切片 + 进度上报
└── data/                      # 运行时数据（uploads/ streams/，gitignore）
```

## 配置（.env）

| 变量 | 默认 | 说明 |
|---|---|---|
| `FRONTEND_PORT` | 8080 | 前端页面端口 |
| `VITE_API_BASE_URL` | http://localhost:8000 | 前端调用的后端 API 基址（浏览器可达地址；Docker 运行时注入，改后重启 frontend 容器即可） |
| `CORS_ORIGINS` | http://localhost:8080,http://localhost:5173 | 后端允许跨域的前端来源，逗号分隔 |
| `FRONTEND_BASE_URL` | http://localhost:8080 | 前端页面基址，用于拼 `play_url` |
| `PORT` | 8000 | 后端 API 端口 |
| `DATA_DIR` | ./data | 上传与切片数据目录 |
| `REDIS_URL` | 空 | Redis 连接；compose 部署自动注入。留空降级为进程内线程池 + JSON 存储（仅单进程开发） |
| `HLS_SEGMENT_SECONDS` | 6 | HLS 切片时长（秒） |
| `MAX_UPLOAD_MB` | 2048 | 上传大小上限 |
| `ALLOWED_EXTENSIONS` | mp4,mkv,… | 允许的视频格式 |
| `FFMPEG_PRESET` / `VIDEO_CRF` | veryfast / 23 | 编码速度与质量 |
| `TRANSCODE_WORKERS` | 2 | 并发转码数 |
| `PUBLIC_BASE_URL` | 空 | 对外基址（域名/反代场景），空则用请求 Host 拼 m3u8 |

部署到服务器时注意：`VITE_API_BASE_URL` 要填浏览器能访问到的后端地址（如 `https://api.example.com`），
同时把前端域名加进 `CORS_ORIGINS`。

## REST API

统一错误格式：`{"error": {"code": 404, "message": "视频不存在"}}`

| 方法 | 路径 | 说明 | 状态码 |
|---|---|---|---|
| POST | `/api/v1/videos` | 上传视频（multipart `file`），创建异步转码任务 | 201 / 413 / 415 |
| GET | `/api/v1/videos?page=1&page_size=20` | 视频列表（分页） | 200 |
| GET | `/api/v1/videos/{id}` | 视频详情与转码状态/进度 | 200 / 404 |
| GET | `/api/v1/videos/{id}/stream` | 获取 m3u8 播放流地址 | 200 / 404 / 409 未就绪 |
| GET | `/api/v1/videos/{id}/events` | SSE 转码进度推送 | 200 / 404 |
| DELETE | `/api/v1/videos/{id}` | 删除视频及切片 | 204 / 404 |
| GET | `/streams/{id}/index.m3u8` | HLS 播放列表（分片同目录） | 200 |
| GET | `/healthz` | 健康检查 | 200 |

```bash
# 上传（立即返回 id 与 pending 状态）
curl -F file=@movie.mp4 http://localhost:8000/api/v1/videos

# 查状态（status: pending → processing → ready，progress 为百分比）
curl http://localhost:8000/api/v1/videos/<id>

# 就绪后拿 m3u8 地址
curl http://localhost:8000/api/v1/videos/<id>/stream
# {"m3u8_url": "http://localhost:8000/streams/<id>/index.m3u8", ...}

# 删除
curl -X DELETE http://localhost:8000/api/v1/videos/<id>
```

## 本地开发（无 Docker，前后端分别启动）

后端：

```bash
cd backend
pip install -r requirements.txt
# 有 Redis：另开终端 arq app.worker.WorkerSettings，并设 REDIS_URL
REDIS_URL=redis://localhost:6379/0 CORS_ORIGINS=http://localhost:5173 uvicorn app.main:app --reload
# 无 Redis：直接启动，自动降级线程池
CORS_ORIGINS=http://localhost:5173 uvicorn app.main:app --reload
```

前端：

```bash
cd frontend
cp .env.example .env   # VITE_API_BASE_URL 指向后端，默认 http://localhost:8000
npm install
npm run dev            # http://localhost:5173
```

## 播放方式

- 网页播放：打开前端页面，在视频库点选视频，或直接访问 `http://localhost:8080/?v=<id>`
- 外部播放器：把 m3u8 地址粘到 VLC / ffplay / 任意 HLS 播放器：
  `ffplay http://localhost:8000/streams/<id>/index.m3u8`
- 嵌入自己的页面：用 hls.js 加载 m3u8 地址（Safari 可原生播放）

## 常见问题

- **页面提示 API 未连接**：检查 `.env` 的 `VITE_API_BASE_URL` 是否为浏览器可达的后端地址，并确认前端域名在后端 `CORS_ORIGINS` 里。
- **上传后一直 pending**：worker 没起来。`docker compose ps` 看 worker 是否 running，`docker compose logs worker` 查日志；确认 redis 健康。
- **m3u8 地址在别的设备打不开**：地址里的 Host 是访问 API 时用的地址。部署到服务器/域名时在 `.env` 设置 `PUBLIC_BASE_URL=https://你的域名` 后重启。
- **端口被占用**：改 `.env` 的 `FRONTEND_PORT` / `PORT`，再 `docker compose up -d`。
- **大文件上传失败**：调大 `.env` 的 `MAX_UPLOAD_MB`；反向代理场景还要同步调大代理的请求体上限（如 nginx `client_max_body_size`）。
- **转码失败**：视频详情的 `error` 字段有 ffmpeg 报错尾部；先确认源文件能在本地正常播放。
- **数据在哪**：`./data/uploads` 原始文件、`./data/streams/<id>/` 切片；Redis 数据在 `redis_data` volume。备份拷走 `data/` 即可。

## 说明

- 前后端分离：前端是独立 React 应用（自己的构建与 nginx 镜像），后端只提供 REST API 与 HLS 切片文件；两者可分别部署、分别扩容。
- 状态与队列：Redis 作 arq broker + 状态存储（Hash），worker 与 API 跨进程共享；Redis 开 AOF 持久化（compose 已配 volume）。
- 无 Redis 降级：进程内线程池执行转码、JSON 文件存状态，功能完整但仅适合单进程开发，重启会把未完成任务标记失败。
- 本服务无鉴权，公网部署请在反向代理层加访问控制。
