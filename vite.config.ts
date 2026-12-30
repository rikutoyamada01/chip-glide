import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { chipGlideSignalingPlugin } from './scripts/signalingPlugin';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [tailwindcss(), react(), chipGlideSignalingPlugin()],
  // Relative base supports GitHub Pages subpath (/chip-glide/) and root hosting (Firebase/Cloudflare)
  base: './',
  build: {
    target: 'es2022',
    minify: 'esbuild',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app/index.html'),
      },
      output: {
        manualChunks: {
          three: ['three'],
          react: ['react', 'react-dom'],
          motion: ['motion'],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
