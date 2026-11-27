import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Content-Security-Policy for the packaged app only (the dev server needs inline scripts for hot reload).
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co",
  "media-src 'self' blob: https://*.supabase.co",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');
const cspPlugin = () => ({
  name: 'familychat-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('</head>', `    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n  </head>`),
});

export default defineConfig({
  plugins: [react(), cspPlugin()],
  base: './',                 // required so file:// loading works in the packaged app
  server: { port: 5273, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
});
