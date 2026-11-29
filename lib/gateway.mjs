import {
  createCipheriv, createDecipheriv, createPrivateKey, ECDH, generateKeyPairSync, randomBytes, sign
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AppError, check, units } from './domain.mjs';

const GATEWAY = 'https://api.truemarkets.co';
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const LIVE_CHAINS = ['base', 'robinhood', 'solana'];
const knownCash = new Set(['USDC', 'USDT', 'USDG', 'USD', 'PYUSD']);

export function destination(chain, input) {
  const value = String(input ?? '').trim();
  if (chain !== 'solana') {
    check(/^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value), 'Enter a valid receiving address.');
    return value.toLowerCase();
  }
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  check(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) && !/^1+$/.test(value), 'Enter a valid Solana address.');
  let number = 0n;
  for (const char of value) number = number * 58n + BigInt(alphabet.indexOf(char));
  const leading = value.match(/^1*/)[0].length;
  check(leading + Math.ceil(number.toString(16).length / 2) === 32, 'Enter a valid Solana address.');
  return value;
}

export function loadGatewayConfig(env = process.env) {
  const names = ['GATEWAY_KEY_FILE', 'GATEWAY_VAULT_KEY'];
  if (!names.some(name => env[name])) return null;
  if (!names.every(name => env[name])) throw Error('Set GATEWAY_KEY_FILE and GATEWAY_VAULT_KEY in .env.');
  let keyFile;
  try { keyFile = JSON.parse(readFileSync(env.GATEWAY_KEY_FILE, 'utf8')); }
  catch { throw Error('Set GATEWAY_KEY_FILE to your True Markets organization key JSON file.'); }
  return gatewayCredentials(keyFile, env.GATEWAY_VAULT_KEY);
}

export function gatewayCredentials(keyFile, vaultKey) {
  const vault = Buffer.from(vaultKey, 'base64url');
  if (vault.length !== 32 || !keyFile.key_id || !keyFile.private_key) {
    throw Error('Check the organization key and the 32-byte vault key.');
  }
  return { originKey: createPrivateKey({ key: keyFile.private_key, format: 'jwk' }).export({format:'pem',type:'pkcs8'}), keyId: keyFile.key_id, vault };
}
export function newSigner(vault, accountId) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(key.x, 'base64url'), Buffer.from(key.y, 'base64url')]);
  const address = ECDH.convertKey(point, 'prime256v1', undefined, undefined, 'compressed').toString('hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', vault, iv);
  cipher.setAAD(Buffer.from(accountId));
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(privateKey.export({ format: 'jwk' })))), cipher.final()]);
  return { publicKey: address, seal: [iv, cipher.getAuthTag(), encrypted].map(buf => buf.toString('base64url')).join('.') };
}
export function signPayloads(config, accountId, signer, payloads) {
  check(Array.isArray(payloads) && payloads.length > 0 && payloads.length <= 24 &&
    payloads.every(item => typeof item.payload === 'string' && item.payload.length > 0), 'Gateway did not return signable payloads.', 502);
  const [iv, tag, encrypted] = signer.seal.split('.').map(part => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', config.vault, iv);
  cipher.setAAD(Buffer.from(accountId));
  cipher.setAuthTag(tag);
  const material = Buffer.concat([cipher.update(encrypted), cipher.final()]);
  const key = createPrivateKey({ format: 'jwk', key: JSON.parse(material.toString()) });
  return payloads.map(({ payload }) => {
    const signature = sign('sha256', Buffer.from(payload), key).toString('hex');
    return Buffer.from(JSON.stringify({ publicKey: signer.publicKey, signature, scheme: 'SIGNATURE_SCHEME_TK_API_P256' })).toString('base64url');
  });
}
export function gatewayNumber(value, optionalZero = false) {
  if (optionalZero && /^0(?:\.0+)?$/.test(String(value))) return 0n;
  return units(value, 18, 'Gateway quantity', optionalZero);
}
export function recognizedCash(symbol, balances) {
  if (knownCash.has(String(symbol).toUpperCase())) return true;
  return balances.some(row => knownCash.has(String(row.symbol).toUpperCase()) && [row.asset_id, row.address].includes(symbol));
}
function listing(row) {
  const allowedAssetClass = ['stock', 'crypto'].includes(row?.asset_class);
  if (!allowedAssetClass || row.venue !== 'defi' || row.type !== 'spot' ||
    !LIVE_CHAINS.includes(row.chain) || !uuid.test(row.id || '') || typeof row.symbol !== 'string' || typeof row.name !== 'string') return null;
  return {
    id: row.id, priceId: uuid.test(row.economic_asset_id || '') ? row.economic_asset_id : row.id,
    chain: row.chain, symbol: row.symbol, name: row.name, issuer: row.issuer,
    address: row.address, assetClass: row.asset_class, status: row.status,
    tradeable: row.tradeable !== false && row.is_active !== false && ['active', 'sell_only'].includes(row.status),
    decimals: Number.isSafeInteger(row.decimals) ? Math.max(0, Math.min(row.decimals, 18)) : 8
  };
}

export class Gateway {
  constructor(config, fetchImpl = fetch, now = Date.now) {
    this.config = config;
    this.fetch = fetchImpl;
    this.now = now;
    this.catalogCache = null;
    this.marketPromise = null;
    this.session = null;
  }

  async raw(path, { method = 'GET', body, authorization, member } = {}) {
    const url = new URL(path, GATEWAY);
    check(url.origin === GATEWAY, 'Gateway request failed.', 502);
    const headers = { Accept: 'application/json' };
    if (authorization) headers.Authorization = 'Bearer ' + authorization;
    if (member) headers['TM-On-Behalf-Of'] = member;
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await this.fetch(url.href, { method, headers, body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual', signal: AbortSignal.timeout(10000) });
    } catch {
      throw new AppError('True Markets did not respond. Check your connection and try again.', 503);
    }
    if (!response.ok) {
      const failure=await response.json().catch(()=>null);
      const code=typeof failure?.code==='string' && /^[a-z][a-z0-9_]{1,63}$/.test(failure.code)?failure.code:null;
      const messages={insufficient_balance:'True Markets reported insufficient balance. Review the amount and fee.',
        quote_stale:'The True Markets quote expired. Request a fresh quote.',
        country_restricted:'This listing is unavailable for your location.'};
      const message=Object.hasOwn(messages,code)?messages[code]:
        'True Markets returned HTTP '+response.status+(code?' ('+code+')':'')+'.';
      const error = new AppError(message,
        [400, 403, 404, 409, 422].includes(response.status) ? response.status : 503);
      error.upstream = response.status;
      if (code) error.code=code;
      const reference = failure?.request_id ?? response.headers.get('x-request-id');
      if (typeof reference === 'string' && /^[a-z0-9._:-]{1,100}$/i.test(reference)) error.requestId = reference;
      throw error;
    }
    try { return await response.json(); }
    catch { throw new AppError('True Markets returned an unreadable response.', 502); }
  }

  async authorization() {
    check(this.config, 'Configure True Markets in .env to use funded trading.', 503);
    if (this.session?.expiresAt > this.now()) return this.session;
    const timestamp = Math.floor(this.now() / 1000);
    const { originKey, keyId } = this.config;
    const signature = sign('sha256', Buffer.from(keyId + '.' + timestamp), { key: originKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const data = await this.raw('/v1/auth/api-key/token', { method: 'POST', body: { key_id: keyId, timestamp, signature } });
    let claims;
    try { claims = JSON.parse(Buffer.from(data.access_token.split('.')[1], 'base64url').toString()); } catch {}
    const org = claims?.tm?.organization_id;
    check(uuid.test(org || ''), 'Gateway did not return an organization ID.', 502);
    const expiresAt = Math.min(this.now() + 3000000, Number(claims.exp) * 1000 - 30000 || Infinity);
    this.session = { token: data.access_token, org, expiresAt };
    return this.session;
  }

  async customer(path, member, method = 'GET', body) {
    const session = await this.authorization();
    return this.raw('/v1/gateway' + path, { authorization: session.token, member, method, body });
  }

  async register(accountId, signer) {
    const session = await this.authorization();
    const data = await this.raw('/v1/account/organizations/' + session.org + '/users', {
      method: 'POST', authorization: session.token,
      body: { external_ref_id: accountId, signer_public_key: signer.publicKey }
    });
    check(uuid.test(data.user_id || '') && Array.isArray(data.wallets), 'Gateway wallets are still being prepared.', 503);
    const wallets = data.wallets.filter(wallet => ['evm', 'solana'].includes(wallet.chain_family)).map(wallet =>
      ({ family: wallet.chain_family, address: destination(wallet.chain_family === 'solana' ? 'solana' : 'base', wallet.address) })
    );
    check(wallets.length > 0, 'The account does not have a funding address yet.', 503);
    return { id: data.user_id, wallets };
  }

  async eligible(item) {
    const { token } = await this.authorization();
    const allow = await this.raw('/v1/gateway/assets/availability', { authorization: token });
    check(/^[A-Z]{2}$/.test(allow.country) && allow.country !== 'XX' &&
      allow.allowed_product_types?.includes('spot') && allow.allowed_asset_classes?.includes(item.assetClass),
    'This listing is unavailable for your location.', 403);
    const rules = await this.raw('/v1/gateway/assets/restrictions', { authorization: token });
    check(Array.isArray(rules.data), 'Regional eligibility could not be verified.', 503);
    const visitor = this.visitorCountry ? this.visitorCountry() : allow.country;
    check(/^[A-Z]{2}$/.test(visitor) && visitor !== 'XX', 'Regional eligibility could not be verified.', 403);
    check(!rules.data.some(rule => (!rule.asset_class || rule.asset_class === item.assetClass) &&
      (!rule.chain || rule.chain === item.chain) && (!rule.venue || rule.venue === 'defi') &&
      (!rule.product_type || rule.product_type === 'spot') &&
      rule.countries?.some(country => [allow.country, visitor].includes(country.code))), 'This listing is unavailable for your location.', 403);
  }

  async catalog() {
    if (this.catalogCache && this.catalogCache.expires > this.now()) return this.catalogCache.data;
    if (this.marketPromise) return this.marketPromise;
    this.marketPromise = this.fetchCatalog()
      .then(data => {
        this.catalogCache = { data, expires: this.now() + 45000 };
        return data;
      })
      .finally(() => { this.marketPromise = null; });
    return this.marketPromise;
  }

  async fetchCatalog() {
    const rows = new Map();
    for (const assetClass of ['stock', 'crypto']) {
      const seen = new Set();
      let cursor;
      let complete = false;
      for (let page = 0; page < 36; page++) {
        const query = new URLSearchParams({ asset_class: assetClass, product_type: 'spot', venue: 'defi', limit: '250' });
        if (cursor) query.set('cursor', cursor);
        const data = await this.raw('/v1/gateway/assets?' + query);
        check(Array.isArray(data.data), 'True Markets did not return a catalog.', 502);
        for (const row of data.data) {
          const parsed = listing(row);
          if (parsed) rows.set(parsed.id, parsed);
        }
        cursor = data.pagination?.next_cursor;
        if (!cursor) {
          complete = true;
          break;
        }
        check(typeof cursor === 'string' && !seen.has(cursor), 'True Markets returned an invalid catalog cursor.', 502);
        seen.add(cursor);
      }
      check(complete, 'True Markets catalog pagination is incomplete.', 502);
    }
    check(rows.size > 0, 'The Gateway catalog is empty.', 503);
    return { assets: [...rows.values()], updated: new Date(this.now()).toISOString() };
  }

  async price(id) {
    const item = (await this.catalog()).assets.find(row => row.id === id);
    check(item, 'Choose a Gateway listing.', 404);
    const now = Math.floor(this.now() / 1000);
    const price = await this.raw('/v1/defi/market/prices/history/point?' +
      new URLSearchParams({ asset_id: item.priceId, timestamp: String(now) }));
    check(price.asset_id === item.priceId && String(price.symbol).toUpperCase() === item.symbol.toUpperCase() &&
      Number.isSafeInteger(price.timestamp) && price.timestamp > 0 && price.timestamp <= now &&
      Number.isFinite(Number(price.price)) && Number(price.price) > 0, 'A matching reference price is unavailable.', 503);
    return { price: price.price, time: price.timestamp * 1000, symbol: item.symbol };
  }
}
