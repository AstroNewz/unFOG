import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Local Vite Dev Middleware for `/api/extract` so `npm run dev` executes the exact
 * same serverless extraction handler (`api/extract.ts`) as Vercel production.
 */
function unfogLocalApiPlugin(): Plugin {
  return {
    name: 'unfog-local-api-extract',
    configureServer(server) {
      server.middlewares.use('/api/extract', async (req: IncomingMessage, res: ServerResponse) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          let parsedBody: unknown = {};
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          if (raw) {
            try {
              parsedBody = JSON.parse(raw);
            } catch {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
              return;
            }
          }

          const mod = await server.ssrLoadModule('/api/extract.ts');
          const handler = mod.default;

          const vercelReq = Object.assign(req, { body: parsedBody });
          const vercelRes = Object.assign(res, {
            status(code: number) {
              res.statusCode = code;
              return vercelRes;
            },
            json(payload: unknown) {
              if (!res.headersSent) {
                res.setHeader('Content-Type', 'application/json');
              }
              res.end(JSON.stringify(payload));
              return vercelRes;
            },
          });

          await handler(vercelReq, vercelRes);
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), unfogLocalApiPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          motion: ['framer-motion'],
          validation: ['zod'],
        },
      },
    },
  },
});
