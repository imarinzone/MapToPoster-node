import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { ApiHandler } from './handler.js';

const CACHEABLE_GET_PATHS = new Set([
  '/api/v1/frames',
  '/api/v1/fonts',
  '/api/v1/cities',
  '/api/v1/features',
]);

function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

function cacheControlMiddleware(req: Request, res: Response, next: NextFunction): void {
  const reqPath = req.path;
  if (reqPath === '/health') {
    res.setHeader('Cache-Control', 'no-store');
  } else if (
    req.method === 'GET' &&
    (reqPath.startsWith('/api/v1/themes') || CACHEABLE_GET_PATHS.has(reqPath))
  ) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  } else if (
    req.method === 'POST' &&
    (reqPath === '/api/v1/poster' || reqPath === '/api/v1/poster/batch')
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  next();
}

export function createApiApp(baseDir: string): Express {
  const app = express();
  const handler = new ApiHandler(baseDir);

  app.use(corsMiddleware);
  app.use(cacheControlMiddleware);
  app.use(express.json({ limit: '25mb' }));

  app.get('/health', handler.health);

  // Serve embedded font files and MapLibre GL worker bundle for the client studio
  app.use('/fonts', express.static(path.join(baseDir, 'fonts')));
  app.use(
    '/maplibre-worker',
    express.static(path.join(baseDir, 'node_modules', 'maplibre-gl', 'dist'), {
      maxAge: '1d',
    })
  );

  const v1 = express.Router();
  v1.get('/themes', handler.listThemes);
  v1.get('/themes/:name', handler.getTheme);
  v1.get('/frames', handler.listFrames);
  v1.get('/fonts', handler.listFonts);
  v1.get('/cities', handler.listCities);
  v1.get('/features', handler.listFeatures);
  v1.get('/geocode', handler.geocode);
  v1.get('/reverse', handler.reverse);
  v1.post('/map-data', handler.getMapData);
  v1.post('/poster', handler.generatePoster);
  v1.post('/poster/pdf', handler.wrapPngToPdf);
  v1.post('/poster/batch', handler.generateBatch);
  app.use('/api/v1', v1);

  const swaggerPath = path.join(baseDir, 'docs', 'swagger.json');
  if (fs.existsSync(swaggerPath)) {
    const swaggerDoc = JSON.parse(fs.readFileSync(swaggerPath, 'utf-8')) as Record<
      string,
      unknown
    >;
    app.use('/swagger', swaggerUi.serve, swaggerUi.setup(swaggerDoc));
  }

  // Handle malformed JSON bodies cleanly
  app.use((err: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (err && err.status === 400) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  });

  return app;
}
