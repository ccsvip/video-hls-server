#!/bin/sh
# 绑定挂载会盖住镜像里的 /app/data。宿主机目录常由 Docker 以 root 创建，
# 容器内 appuser 无法 mkdir。这里在 root 下建目录并改属主，再降权执行。
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
mkdir -p "${DATA_DIR}/uploads" "${DATA_DIR}/streams"

if [ "$(id -u)" = "0" ]; then
  chown appuser:appuser "${DATA_DIR}" "${DATA_DIR}/uploads" "${DATA_DIR}/streams"
  exec setpriv --reuid=appuser --regid=appuser --init-groups --inh-caps=-all "$@"
fi

exec "$@"
