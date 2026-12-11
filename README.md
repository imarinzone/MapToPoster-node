# MapToPoster — Node.js Express API

Generate city map posters from OpenStreetMap data, migrated to Node.js (Express + TypeScript).

## Features

- Generate city map posters sized for Instagram (1080 × 1350 px), print (A4/A3 at 300 DPI), square, and desktop wallpaper presets
- 17 built-in color themes (`themes/*.json`)
- Provide coordinates (`lat`/`lon`) or choose from the embedded cities list (`city`/`country`)
- Export single posters as PNG or PDF, or batch-generate multiple themes as a ZIP archive
- Map layer toggles (`include_roads`, `include_water`, `include_parks`, `include_railways`)
- Interactive Swagger UI at `/swagger/` (and `/` redirects to `/swagger/`)

## Quick Start

```bash
npm install
npm run dev
```

Server starts on `http://0.0.0.0:3000`. Set `PORT` env var to change.

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/` | Redirects to Swagger UI |
| `POST` | `/api/v1/poster` | Generate a poster (returns PNG or PDF) |
| `POST` | `/api/v1/poster/batch` | Generate posters for multiple themes (returns ZIP) |
| `GET`  | `/api/v1/themes` | List available themes |
| `GET`  | `/api/v1/themes/:name` | Get theme details |
| `GET`  | `/api/v1/frames` | List available frame/size presets |
| `GET`  | `/api/v1/fonts` | List available poster fonts |
| `GET`  | `/api/v1/cities` | List supported cities with coordinates |
| `GET`  | `/api/v1/features` | List map layer toggles |
| `GET`  | `/health` | Health check |
| `GET`  | `/swagger/` | Interactive Swagger UI |

## Environment Variables

See `.env.example`:

- `PORT` (default `3000`)
- `MAPTOPOSTER_DEFAULT_DISTANCE` (default `18000`)
- `MAPTOPOSTER_DEFAULT_THEME` (default `terracotta`)
- `MAPTOPOSTER_MAX_DIMENSION` (default `6000`)
- `OVERPASS_URL` (default `https://overpass-api.de/api/interpreter`)
- `OVERPASS_TIMEOUT_SEC` (default `60`)
- `OVERPASS_RATE_LIMIT_MS` (default `500`)
- `OVERPASS_MAX_RETRIES` (default `3`)

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
