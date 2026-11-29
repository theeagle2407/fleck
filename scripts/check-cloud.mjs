import { Miniflare, convertV4MiniflareOptions as convert } from 'miniflare';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  ECDH,
  createPublicKey,
  verify
} from 'node:crypto';
import { Wallet } from 'ethers';
import { initialState } from '../lib/api.mjs';
import { writeCloudEntry } from './cloud-entry.mjs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const origin = 'https://fleck.example';
const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
  format: 'jwk'
});
const vault = randomBytes(32);
const root = fileURLToPath(new URL('../', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'fleck-runtime-'));
const source = mkdtempSync(join(root, '.fleck-deploy-'));
process.on('exit', () => {
  rmSync(source, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});
const entry = writeCloudEntry(source, initialState(), vault);
const bundle = join(work, 'bundle');
execFileSync(
  process.execPath,
  [
    join(root, 'node_modules/wrangler/bin/wrangler.js'),
    'deploy',
    entry,
    '--config',
    join(root, 'wrangler.jsonc'),
    '--dry-run',
    '--outdir',
    bundle
  ],
  { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }
);
const owner = Wallet.createRandom(),
  org = randomUUID(),
  user = randomUUID();
let signer,
  submitted = 0;
const usd = randomUUID(),
  asset = randomUUID(),
  order = randomUUID();
const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const marketRow = (id, symbol, asset_class, address) => ({
  id,
  symbol,
  name: symbol,
  asset_class,
  address,
  chain: 'base',
  venue: 'defi',
  type: 'spot',
  status: 'active',
  tradeable: true
});
const options = {
  modules: true,
  script: readFileSync(join(bundle, 'entry.js'), 'utf8'),
  compatibilityDate: '2026-06-01',
  compatibilityFlags: ['nodejs_compat'],
  cf: false,
  durableObjects: { FLECK_STATE: { className: 'FleckState', useSQLite: true } },
  durableObjectsPersist: join(work, 'state'),
  bindings: {
    GATEWAY_ORGANIZATION_KEY: JSON.stringify({ key_id: 'fixture', private_key: key }),
    GATEWAY_VAULT_KEY: vault.toString('base64url')
  },
  outboundService: async (req) => {
    const path = new URL(req.url).pathname;
    if (path.endsWith('/token'))
      return Response.json({
        access_token:
          'fixture.' +
          Buffer.from(
            JSON.stringify({ tm: { organization_id: org }, exp: Date.now() / 1000 + 300 })
          ).toString('base64url') +
          '.fixture'
      });
    if (path.endsWith('/users')) {
      signer = (await req.json()).signer_public_key;
      assert.match(signer, /^(02|03)[a-f0-9]{64}$/);
      return Response.json({
        user_id: user,
        wallets: [{ chain_family: 'evm', address: owner.address }]
      });
    }
    if (path.endsWith('/balances'))
      return Response.json({
        data: [
          {
            asset_id: usd,
            chain: 'base',
            symbol: 'USDC',
            address: usdc,
            total: '5',
            available: '5',
            venue: 'defi'
          }
        ]
      });
    if (path.endsWith('/assets'))
      return Response.json({
        data:
          new URL(req.url).searchParams.get('asset_class') === 'stock'
            ? [marketRow(asset, 'STK', 'stock', owner.address)]
            : [marketRow(usd, 'USDC', 'crypto', usdc)]
      });
    if (path.endsWith('/availability'))
      return Response.json({
        country: 'NG',
        allowed_product_types: ['spot'],
        allowed_asset_classes: ['stock']
      });
    if (path.endsWith('/restrictions')) return Response.json({ data: [] });
    if (path.endsWith('/orders'))
      return Response.json({
        order_id: order,
        status: 'initialized',
        venue: 'defi',
        quote: { qty: '1', qty_out: '0.1', base_asset: asset, quote_asset: usd, fee: '0', issues: [] },
        payloads: [{ payload: 'fixture-order' }]
      });
    if (path.endsWith(order + '/execute')) {
      const { signatures } = await req.json();
      const stamp = JSON.parse(Buffer.from(signatures[0], 'base64url'));
      assert.equal(stamp.publicKey, signer);
      const point = ECDH.convertKey(Buffer.from(signer, 'hex'), 'prime256v1');
      const pub = createPublicKey({
        format: 'jwk',
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: point.subarray(1, 33).toString('base64url'),
          y: point.subarray(33).toString('base64url')
        }
      });
      assert.ok(
        verify('sha256', Buffer.from('fixture-order'), pub, Buffer.from(stamp.signature, 'hex'))
      );
      submitted++;
      return Response.json({ status: 'pending' });
    }
    if (path.endsWith(order)) return Response.json({ order_id: order, status: 'pending' });
    throw Error('Unexpected network request ' + path);
  }
};
let mf = new Miniflare({ ...convert(options), resourcePersistencePath: options.durableObjectsPersist });
let cookie;
const call = async (path, data) => {
  const r = await mf.dispatchFetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    cf: { country: 'NG' },
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: data ? JSON.stringify(data) : undefined
  });
  const t = await r.text();
  assert.equal(r.status, 200, t);
  if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return JSON.parse(t);
};
try {
  assert.equal((await call('session')).available, true);
  let challenge = await call('auth/challenge', { address: owner.address, chain: 8453 });
  await call('auth/verify', {
    id: challenge.id,
    signature: await owner.signMessage(challenge.message)
  });
  const acct = await call('wallet/initialize', {});
  assert.equal(acct.fundAddress, owner.address.toLowerCase());
  const draft = await call('trades/prepare', {
    requestId: randomUUID(),
    chain: 'base',
    side: 'buy',
    asset,
    amount: '1',
    limit: '2'
  });
  await call('trades/execute', { id: draft.id, signature: await owner.signMessage(draft.message) });
  assert.equal(submitted, 1);
  await mf.dispose();
  mf = new Miniflare({ ...convert(options), resourcePersistencePath: options.durableObjectsPersist });
  assert.equal((await call('session')).address, owner.address.toLowerCase());
  assert.equal((await call('wallet')).fundAddress, owner.address.toLowerCase());
  console.log(
    'Cloud runtime passed: wallet signature, funding account, approved order stamp and restart persistence. Gateway calls used test fixtures.'
  );
} finally {
  await mf.dispose();
}
