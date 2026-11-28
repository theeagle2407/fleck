import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.mjs';
import { AppError, check } from './lib/domain.mjs';
import { Gateway, loadGatewayConfig, uuid } from './lib/gateway.mjs';
import { WalletSessions } from './lib/wallets.mjs';
import { Trading } from './lib/trading.mjs';
import { Commerce } from './lib/commerce.mjs';
import { GiftCheckout } from './lib/gift-checkout.mjs';
import { Baskets } from './lib/baskets.mjs';
import { Community } from './lib/community.mjs';
import { verifyPurchaseReceipt } from './lib/receipt.mjs';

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

function reply(res, status, payload, cookie) {
  res.writeHead(status, {
    ...headers, 'Content-Type': 'application/json; charset=utf-8',
    ...(cookie ? { 'Set-Cookie': cookie } : {})
  });
  res.end(JSON.stringify(payload));
}
async function readJson(req) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Send JSON for this action.', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 32768, 'Request is too large.', 413);
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
  check(data && typeof data === 'object' && !Array.isArray(data), 'Send a valid JSON object.');
  return data;
}
const validId = (id, pattern = /^[a-f0-9]{40}([a-f0-9]{8})?$/) => {
  check(typeof id === 'string' && pattern.test(id), 'This record is unavailable.', 404);
  return id;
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
const initialState = () => ({
  challenges: {}, sessions: {}, accounts: {}, transactions: {},
  holds: {}, drafts: {}, offers: {}, boxes: {}, assignments: {}, purchases: {}, giftPlans: {}
});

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
  const cookieFor = value => site ? value + '; Secure' : value;
  const store = new Store(dbPath, initialState);
  const auth = new WalletSessions(store, now);
  const trade = new Trading(store, gateway, now, fetchReceipt);
  const commerce = new Commerce(store, trade, now);
  const gifts = new GiftCheckout(store, trade, commerce, now);
  const baskets = new Baskets(store, trade, now);
  const community = new Community(store, now);

  async function finishTransaction(owner, payload, execute) {
    const id = validId(payload.id, uuid);
    const row = store.snapshot().transactions[id];
    check(row?.owner === owner && row.purpose !== 'delivery', 'This transaction is unavailable for your wallet.', 404);
    const record = execute ? await trade.execute(owner,id,payload.signature) : await trade.refresh(owner,id);
    return { trade:record, purchase:commerce.purchase(owner,record) };
  }
  const reads = new Map([
    ['/api/session', owner => ({ address:owner, available:Boolean(gateway.config),
      ...commerce.snapshot(owner), basketRecipes:baskets.list(), giftPlans:gifts.active(owner) })],
    ['/api/catalog', () => trade.catalog()],
    ['/api/receipt', () => verifyPurchaseReceipt()],
    ['/api/community', owner => community.read(owner)],
    ['/api/wallet', async owner => ({ ...(await trade.account(owner)), history:trade.history(owner) })],
    ['/api/activity', owner => ({history:trade.history(owner,{includeQuotes:false})})]
  ]);
  const actions = new Map([
    ['/api/wallet/initialize', async owner => {
      await trade.register(owner);
      return trade.account(owner);
    }],
    ['/api/trades/prepare', (owner, body, origin) => trade.prepare(owner,body,origin)],
    ['/api/trades/execute', (owner, body) => finishTransaction(owner,body,true)],
    ['/api/trades/refresh', (owner, body) => finishTransaction(owner,body,false)],
    ['/api/offers/draft', (owner, body, origin) => commerce.draft(owner,body,origin)],
    ['/api/offers/publish', (owner, body) => commerce.publish(owner,validId(body.id),body.signature)],
    ['/api/offers/claim', (owner, body) => commerce.claim(owner,validId(body.id))],
    ['/api/offers/draw', (owner, body) => commerce.draw(owner,validId(body.id))],
    ['/api/offers/release', (owner, body) => commerce.release(owner,validId(body.id))],
    ['/api/offers/checkout', (owner, body, origin) => commerce.checkout(owner,{...body,offer:validId(body.offer)},origin)],
    ['/api/baskets/draft', (owner, body, origin) => baskets.draft(owner,body,origin)],
    ['/api/baskets/publish', (owner, body) => baskets.publish(owner,validId(body.id),body.signature)],
    ['/api/baskets/checkout', (owner, body) => gifts.createBasket(owner,body,baskets.get(validId(body.recipe)))],
    ['/api/gifts/checkout', (owner, body) => gifts.create(owner,body)],
    ['/api/gifts/next', (owner, body, origin) => gifts.next(owner,validId(body.id,uuid),origin,body.deliveryFees)],
    ['/api/gifts/edit', (owner, body) => gifts.edit(owner,validId(body.id,uuid),body)],
    ['/api/gifts/cancel', (owner, body) => gifts.cancel(owner,validId(body.id,uuid),body.onlyUnsubmitted===true)],
    ['/api/profile/draft', (owner, body, origin) => community.draft(owner,body,origin)],
    ['/api/profile/verify', (owner, body) => community.verify(owner,validId(body.id),body.signature)],
    ['/api/rewards/check-in', owner => community.checkIn(owner)],
    ['/api/boxes/open', (owner, body, origin) => commerce.open(owner,validId(body.id),origin,body.recipient)],
    ['/api/boxes/prepare-send', (owner, body, origin) => commerce.prepareAssignment(owner,validId(body.id),body.to,origin)],
    ['/api/boxes/send', (owner, body) => commerce.assign(owner,validId(body.id),body.signature)]
  ]);

  const server = createServer(async (req,res) => {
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
      const owner = auth.current(req);
      if (req.method === 'GET') {
        if (path.startsWith('/api/price/')) return reply(res,200,await gateway.price(validId(path.slice(11),uuid)));
        if (path.startsWith('/api/offer/')) return reply(res,200,commerce.getOffer(owner,validId(path.slice(11))));
        if (path.startsWith('/api/basket/')) return reply(res,200,baskets.get(validId(path.slice(12))));
        if (path.startsWith('/api/gift-checkout/')) {
          check(owner,'Connect your wallet to view the gift checkout.',401);
          return reply(res,200,gifts.get(owner,validId(path.slice('/api/gift-checkout/'.length),uuid)));
        }
        if (path.startsWith('/api/box/')) {
          check(owner,'Connect your wallet to see this box.',401);
          return reply(res,200,commerce.box(owner,validId(path.slice(9))));
        }
        if (reads.has(path)) {
          if (path === '/api/wallet') check(owner,'Connect your wallet to see your balances.',401);
          if (path === '/api/activity') check(owner,'Connect your wallet to see your activity.',401);
          return reply(res,200,await reads.get(path)(owner));
        }
      } else if (req.method === 'POST') {
        check(req.headers.origin === origin,'Open this action from the Fleck app.',403);
        const body = await readJson(req);
        if (path === '/api/auth/challenge') return reply(res,200,auth.challenge(body,origin));
        if (path === '/api/auth/verify') {
          validId(body.id);
          const session = auth.verify(body,origin,auth.key(req));
          return reply(res,200,{address:session.address},cookieFor(session.cookie));
        }
        if (path === '/api/auth/disconnect') return reply(res,200,{address:null},cookieFor(auth.logout(req)));
        if (actions.has(path)) {
          check(owner,'Connect your wallet to continue.',401);
          return reply(res,200,await actions.get(path)(owner,body,origin));
        }
      } else throw new AppError('Method unavailable.',405);
      throw new AppError('Page unavailable.',404);
    } catch (error) {
      if (res.headersSent) return res.end();
      reply(res,error.status || 500,{
        error:error.status ? error.message : 'Fleck could not finish this request.',
        ...(error instanceof AppError && error.deliveryQuote?{deliveryQuote:error.deliveryQuote}:{})
      });
      if (!error.status) console.warn('Fleck request failed.',error.name);
    }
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
