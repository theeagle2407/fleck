import { AppError, check } from './domain.mjs';
import { uuid } from './gateway.mjs';
import { WalletSessions } from './wallets.mjs';
import { Trading } from './trading.mjs';
import { Commerce } from './commerce.mjs';
import { GiftCheckout } from './gift-checkout.mjs';
import { Baskets } from './baskets.mjs';
import { Community } from './community.mjs';
import { verifyPurchaseReceipt } from './receipt.mjs';

function reply(status, payload, cookie) {
  return Response.json(payload, { status, headers:{
    'Cache-Control': 'no-store', 'X-Content-Type-Options':'nosniff',
    ...(cookie ? { 'Set-Cookie':cookie } : {})
  }});
}
async function readJson(req, stream) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Send JSON for this action.', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of stream ?? []) {
    size += chunk.length;
    check(size <= 32768, 'Request is too large.', 413);
    chunks.push(Buffer.from(chunk));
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
export const initialState = () => ({
  challenges: {}, sessions: {}, accounts: {}, transactions: {},
  holds: {}, drafts: {}, offers: {}, boxes: {}, assignments: {}, purchases: {}, giftPlans: {}
});

export function createApi({ store, now = Date.now, gateway, fetchReceipt = fetch }) {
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
    ['/api/receipt', () => verifyPurchaseReceipt(fetchReceipt)],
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

  return async function dispatch({ method, headers, stream, url, origin, secure }) {
    const req = { method, headers };
    const path = url.pathname;
    const owner = auth.current(req);
    if (req.method === 'GET') {
      if (path.startsWith('/api/price/')) return reply(200,await gateway.price(validId(path.slice(11),uuid)));
      if (path.startsWith('/api/offer/')) return reply(200,commerce.getOffer(owner,validId(path.slice(11))));
      if (path.startsWith('/api/basket/')) return reply(200,baskets.get(validId(path.slice(12))));
      if (path.startsWith('/api/gift-checkout/')) {
        check(owner,'Connect your wallet to view the gift checkout.',401);
        return reply(200,gifts.get(owner,validId(path.slice('/api/gift-checkout/'.length),uuid)));
      }
      if (path.startsWith('/api/box/')) {
        check(owner,'Connect your wallet to see this box.',401);
        return reply(200,commerce.box(owner,validId(path.slice(9))));
      }
      if (reads.has(path)) {
        if (path === '/api/wallet') check(owner,'Connect your wallet to see your balances.',401);
        if (path === '/api/activity') check(owner,'Connect your wallet to see your activity.',401);
        return reply(200,await reads.get(path)(owner));
      }
    } else if (req.method === 'POST') {
      check(req.headers.origin === origin,'Open this action from the Fleck app.',403);
      const body = await readJson(req, stream);
      if (path === '/api/auth/challenge') return reply(200,auth.challenge(body,origin));
      if (path === '/api/auth/verify') {
        validId(body.id);
        const session = auth.verify(body,origin,auth.key(req));
        return reply(200,{address:session.address},session.cookie + (secure ? '; Secure' : ''));
      }
      if (path === '/api/auth/disconnect') return reply(200,{address:null},auth.logout(req) + (secure ? '; Secure' : ''));
      if (actions.has(path)) {
        check(owner,'Connect your wallet to continue.',401);
        return reply(200,await actions.get(path)(owner,body,origin));
      }
    } else throw new AppError('Method unavailable.',405);
    throw new AppError('Page unavailable.',404);
  };
}

export function errorReply(error) {
  return reply(error.status || 500,{
        error:error.status ? error.message : 'Fleck could not finish this request.',
        ...(error instanceof AppError && error.deliveryQuote?{deliveryQuote:error.deliveryQuote}:{})
      });
}
