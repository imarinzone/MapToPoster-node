import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiApp } from './src/router.js';

const baseDir = path.resolve(process.cwd());
const port = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const host = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = createApiApp(baseDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const clientDist = path.join(baseDir, 'dist', 'client');
    if (fs.existsSync(clientDist)) {
      app.use(express.static(clientDist));
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(clientDist, 'index.html'));
      });
    }
  }

  app.listen(port, host, () => {
    console.log(`MapToPoster Studio listening on http://${host}:${port}`);
    console.log(`Swagger UI: http://localhost:${port}/swagger/`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
