import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
  },
  test: {
    environment: 'jsdom',
    // 本环境（容器沙箱）里默认 threads 池在回收 worker 时会崩溃，vmThreads 稳定
    pool: 'vmThreads',
    include: ['test/**/*.test.ts'],
  },
});
