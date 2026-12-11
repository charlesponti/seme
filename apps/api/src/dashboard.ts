// src/dashboard.ts — serve the built web dashboard from the API process.
//
// Packaged layout: the API lives under /api (the same prefix the dev proxy
// uses), `/health` stays at the root, and everything else is the static SPA
// build with `_shell.html` as the fallback for client-side routes.

import { Hono } from 'hono';
import * as fs from 'node:fs';
import * as path from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** Finds the built dashboard, or null when there isn't one (plain API dev). */
export function findWebDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = [
    env.SEME_WEB_DIR,
    path.resolve(__dirname, '../web'), // npm package: <pkg>/web
    path.resolve(__dirname, '../../web/dist/client'), // monorepo checkout
  ].filter((p): p is string => !!p);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, '_shell.html'))) return dir;
  }
  return null;
}

function safeFile(webDir: string, urlPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const file = path.resolve(webDir, '.' + path.posix.normalize('/' + rel));
  if (file !== webDir && !file.startsWith(webDir + path.sep)) return null;
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** Wraps the API app so one process serves both the API and the dashboard. */
export function withDashboard(api: Hono, webDir: string): Hono {
  const root = new Hono();

  root.route('/api', api);
  // Health stays at the root so probes and `seme status` don't need the prefix.
  root.get('/health', (c) => api.fetch(c.req.raw));

  root.get('*', (c) => {
    const urlPath = new URL(c.req.url).pathname;
    const file = safeFile(webDir, urlPath);
    if (file) {
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const immutable = urlPath.startsWith('/assets/');
      return new Response(new Uint8Array(fs.readFileSync(file)), {
        headers: {
          'Content-Type': type,
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        },
      });
    }
    // A path with an extension that isn't a file is a real 404, not a route.
    if (path.extname(urlPath)) return c.text('Not found', 404);
    return new Response(fs.readFileSync(path.join(webDir, '_shell.html')), {
      headers: { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' },
    });
  });

  return root;
}
