# 前端多阶段构建：Node 构建静态资源，nginx 托管
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
ARG VITE_API_BASE_URL=http://localhost:8000
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
# 运行时注入 API 基址：启动时按 API_BASE_URL 重写 config.js，无需重建镜像
COPY docker-entrypoint.sh /docker-entrypoint.d/40-runtime-config.sh
# Windows 检出可能带 CRLF，Alpine 会把 shebang 解析成 /bin/sh\r 并报 not found
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh \
 && chmod +x /docker-entrypoint.d/40-runtime-config.sh
EXPOSE 80
