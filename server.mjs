import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.mjs';
import { AppError, check } from './lib/domain.mjs';
import { Gateway, loadGatewayConfig } from './lib/gateway.mjs';
import { createApi, errorReply, initialState } from './lib/api.mjs';

const staticRoot = fileURLToPath(new URL('./public/', import.meta.url));
const formats = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.png', 'image/png'], ['.webp', 'image/webp'], ['.woff2', 'font/woff2']
]);
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
};

async function serve(req, res, url) {
  check(req.method === 'GET' || req.method === 'HEAD', 'Method unavailable.', 405);
  const path = resolve(staticRoot, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  const contentType = formats.get(extname(path));
  const prefix = staticRoot.endsWith(sep) ? staticRoot : staticRoot + sep;
  check(path.startsWith(prefix) && contentType, 'Page unavailable.', 404);
  let content;
  try { content = await readFile(path); }
  catch { throw new AppError('Page unavailable.', 404); }
  res.writeHead(200, { ...headers, 'Content-Type': contentType, 'Content-Length': content.length });
  res.end(req.method === 'HEAD' ? undefined : content);
}
export function createApp({
  dbPath = process.env.FLECK_DB_PATH || fileURLToPath(new URL('./.data/live.sqlite', import.meta.url)),
  publicOrigin = process.env.FLECK_PUBLIC_ORIGIN || '',
  now = Date.now,
  gateway = new Gateway(loadGatewayConfig(), fetch, now),
  fetchReceipt = fetch
} = {}) {
  const site = publicOrigin ? new URL(publicOrigin) : null;
  if (site && (site.protocol !== 'https:' || site.pathname !== '/' || site.username || site.password || site.search || site.hash)) {
    throw new Error('FLECK_PUBLIC_ORIGIN must be a plain HTTPS origin.');
  }
  const store = new Store(dbPath, initialState);
  const dispatch = createApi({store, now, gateway, fetchReceipt});
  const server = createServer(async (req,res) => {
    let response;
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      const allowed = site ? host?.toLowerCase() === site.host : host === '127.0.0.1:' + port || host === 'localhost:' + port;
      check(allowed,'Use the configured Fleck address.',403);
      const origin = site?.origin || 'http://' + host;
      const url = new URL(req.url,origin);
      check(url.origin === origin,'Use the local Fleck address.',403);
      const path = url.pathname;
      if (!path.startsWith('/api/')) return await serve(req,res,url);
      response = await dispatch({method:req.method, headers:req.headers, stream:req, url, origin, secure:Boolean(site)});
    } catch (error) {
      if (res.headersSent) return res.end();
      response = errorReply(error);
    }
    res.writeHead(response.status,{...headers,...Object.fromEntries(response.headers)});
    res.end(await response.text());
  });
  server.on('close', () => store.close());
  return { server, store };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('PORT must be between 1024 and 65535.');
  const { server } = createApp();
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? 'That port is in use. Set PORT=4318 in .env and restart.' : 'Fleck could not start.');
    process.exitCode = 1;
  });
  server.listen(port,'127.0.0.1',() => console.log('Fleck is running at http://127.0.0.1:' + port));
}
