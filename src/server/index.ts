import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';

const here = dirname(fileURLToPath(import.meta.url));
const clientDir = resolve(here, '../../dist/client');
const portArg = process.argv.find((a) => a.startsWith('--port='))?.slice(7);
// 3000 by default: OpenRouter's login only redirects back to localhost on port 3000.
const port = Number(portArg) || Number(process.env.PORT) || 3000;

const app = createApp();

if (existsSync(resolve(clientDir, 'index.html'))) {
  app.use(express.static(clientDir, { index: 'index.html', maxAge: '1h' }));
  // SPA fallback: any non-API GET that didn't match a file serves index.html
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(resolve(clientDir, 'index.html'));
  });
}

app.listen(port, () => {
  console.log(`Edify server listening on http://localhost:${port}`);
});
