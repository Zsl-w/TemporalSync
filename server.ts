import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { handleApiRequest } from './shared/api-handler';

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  app.disable('x-powered-by');
  app.use((_request, response, next) => {
    response.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      ...(process.env.NODE_ENV === 'production' ? {
        'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'; img-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self' 'unsafe-inline'; connect-src 'self' https:",
      } : {}),
    });
    next();
  });
  app.use('/api/blogs', express.raw({ type: '*/*', limit: '5mb' }));
  app.use('/api', express.json({ limit: '32kb' }));
  const bodyErrorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    const tooLarge = typeof error === 'object' && error !== null &&
      (('type' in error && error.type === 'entity.too.large') || ('status' in error && error.status === 413));
    if (tooLarge || error instanceof SyntaxError) {
      response.setHeader('Cache-Control', 'no-store');
      response.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Request body too large' : 'Invalid JSON body' });
      return;
    }
    next(error);
  };
  app.use('/api', bodyErrorHandler);
  app.use('/api', async (req, res, next) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) value.forEach((entry) => headers.append(key, entry));
        else if (value !== undefined) headers.set(key, value);
      }
      const isBlogRoute = req.originalUrl.startsWith('/api/blogs');
      const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      let body: BodyInit | undefined;
      if (hasBody) {
        if (Buffer.isBuffer(req.body)) {
          body = req.body.byteLength > 0
            ? new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength)
            : undefined;
        } else if (!isBlogRoute && req.body !== undefined) {
          body = JSON.stringify(req.body);
        }
      }
      if (body !== undefined) {
        headers.delete('content-length');
        headers.delete('content-encoding');
      }
      const request = new Request(`${req.protocol}://${req.headers.host || `localhost:${port}`}${req.originalUrl}`, {
        method: req.method, headers, body,
      });
      const result = await handleApiRequest(request, undefined, { runtime: 'express', clientIp: req.ip || req.socket.remoteAddress });
      res.status(result.status);
      result.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) { next(error); }
  });
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(distPath, { setHeaders: (response, file) => {
      if (path.basename(file) === 'index.html') response.setHeader('Cache-Control', 'no-cache');
    } }));
    app.get('*', (_request, response) => {
      response.setHeader('Cache-Control', 'no-cache');
      response.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.listen(port, '0.0.0.0', () => console.log(`Server running on http://localhost:${port}`));
}
void startServer();
