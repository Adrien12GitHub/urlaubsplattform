import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Lokal läuft die API separat; live liefert sie das gebaute Frontend selbst aus (eine Domain, kein CORS).
    proxy: { '/api': 'http://localhost:3000', '/mock': 'http://localhost:3000' },
  },
});
