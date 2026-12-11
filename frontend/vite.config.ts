import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { authMock } from './mock/auth-mock';

// /auth y /api van al BFF (npm run bff, puerto 8787), que habla con Keycloak y con el gateway.
// `--mode mock` (npm run dev:mock) los responde con un simulador en memoria, sin BFF ni red.
const BFF = 'http://127.0.0.1:8787';

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'mock' ? [authMock()] : [])],
  server: {
    port: 5173,
    strictPort: true, // Keycloak solo acepta volver a http://localhost:5173/auth/callback
    proxy: mode === 'mock' ? undefined : { '^/(auth|api)/': BFF }
  },
  build: {
    rollupOptions: {
      output: { manualChunks: { three: ['three'], gsap: ['gsap', '@gsap/react', 'lenis'] } }
    }
  }
}));
