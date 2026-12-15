#!/bin/sh
# 按 API_BASE_URL 环境变量生成运行时配置（前端 config.js）
set -e
cat > /usr/share/nginx/html/config.js <<EOF
window.__CONFIG__ = { API_BASE_URL: "${API_BASE_URL:-}" };
EOF
