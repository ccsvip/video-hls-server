// 运行时配置：Docker 部署时由 entrypoint 按 API_BASE_URL 环境变量重写；
// 本地开发留空则走 VITE_API_BASE_URL（见 frontend/.env.example）。
window.__CONFIG__ = { API_BASE_URL: "" };
