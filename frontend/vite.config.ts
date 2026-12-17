import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    // 开发时同源代理到本地后端，与生产 nginx 的转发规则保持一致
    proxy: {
      '/api': 'http://localhost:8000',
      '/streams': 'http://localhost:8000',
      '/healthz': 'http://localhost:8000',
    },
  },
});
