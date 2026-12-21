import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import path from 'path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { handleApiRequest } from './shared/api-handler';

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    const isProduction = process.env.NODE_ENV === 'production';
    const forwardedProto = typeof request.headers['x-forwarded-proto'] === 'string'
      ? request.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
    const isHttps = request.secure || forwardedProto === 'https';
    response.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      ...(isProduction ? {
        'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'; img-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; connect-src 'self' https:",
        ...(isHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      } : {}),
    });
    next();
  });
  app.use('/api/blogs/admin/auth', express.json({ limit: '4kb' }));
  app.use('/api/blogs', express.raw({ type: '*/*', limit: '5mb' }));
  app.use('/api/reader/auth', express.json({ limit: '4kb' }));
  app.use('/api/reader/ai', express.json({ limit: '128kb' }));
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
      const rawHost = req.headers.host;
      const host = typeof rawHost === 'string' && rawHost.trim() ? rawHost.trim() : `localhost:${port}`;
      let request: Request;
      try {
        request = new Request(`${req.protocol}://${host}${req.originalUrl}`, {
          method: req.method, headers, body,
        });
      } catch {
        res.setHeader('Cache-Control', 'no-store');
        res.status(400).json({ error: 'Invalid Host header' });
        return;
      }
      const result = await handleApiRequest(request, undefined, { runtime: 'express', clientIp: req.ip || req.socket.remoteAddress });
      res.status(result.status);
      const setCookies = typeof result.headers.getSetCookie === 'function' ? result.headers.getSetCookie() : [];
      result.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        res.setHeader(key, value);
      });
      for (const cookie of setCookies) {
        res.append('Set-Cookie', cookie);
      }
      if (result.body) {
        const nodeStream = Readable.fromWeb(result.body as unknown as NodeReadableStream<Uint8Array>);
        nodeStream.on('error', (streamError) => {
          if (!res.headersSent) next(streamError);
          else res.destroy(streamError);
        });
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch (error) { next(error); }
  });
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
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
