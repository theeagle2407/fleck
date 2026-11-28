import { verifyMessage, getAddress } from 'ethers';
import { address, check, hash, token } from './domain.mjs';
import { NETWORKS } from '../public/networks.js';

const CHALLENGE_TTL = 5 * 60000;
const SESSION_TTL = 12 * 3600000;

export function matchesSignature(owner, message, signature) {
  if (typeof signature !== 'string' || !/^0x(?:[0-9a-f]{130}|[0-9a-f]{128})$/i.test(signature)) return false;
  try { return verifyMessage(message,signature).toLowerCase() === owner; }
  catch { return false; }
}
export function authorizationText(origin, owner, title, lines, id, expires) {
  return [
    title, '', 'Wallet: ' + getAddress(owner), ...lines, '',
    'Origin: ' + origin, 'Request: ' + id, 'Expires: ' + new Date(expires).toISOString()
  ].join('\n');
}
export class WalletSessions {
  constructor(store, now) {
    this.store = store;
    this.now = now;
  }
  challenge(input, origin) {
    const owner = address(input.address);
    const chain = Number(input.chain);
    check(Object.values(NETWORKS).some(item => item.id === chain), 'Switch your wallet to Base or Robinhood Chain first.');
    const id = token(20);
    const time = this.now();
    const expires = time + CHALLENGE_TTL;
    const message = [
      new URL(origin).host + ' wants you to sign in with your Ethereum account:',
      getAddress(owner), '', 'Sign in to Fleck.', '',
      'URI: ' + origin, 'Version: 1', 'Chain ID: ' + chain, 'Nonce: ' + id,
      'Issued At: ' + new Date(time).toISOString(), 'Expiration Time: ' + new Date(expires).toISOString()
    ].join('\n');
    this.store.update(state => {
      for (const [id, request] of Object.entries(state.challenges)) {
        if (request.expires <= time) delete state.challenges[id];
      }
      check(Object.keys(state.challenges).length < 200, 'Wallet sign-in is busy. Try again shortly.', 429);
      state.challenges[id] = { owner, message, origin, expires };
    });
    return { id, message, expires };
  }
  verify(input, origin, previous) {
    const secret = token(32);
    const key = hash(secret);
    const time = this.now();
    return this.store.update(state => {
      const request = state.challenges[input.id];
      check(request && request.origin === origin && request.expires > time &&
        matchesSignature(request.owner,request.message,input.signature), 'This wallet signature is invalid or expired.', 401);
      delete state.challenges[input.id];
      if (previous) delete state.sessions[previous];
      for (const [id, session] of Object.entries(state.sessions)) {
        if (session.expires <= time) delete state.sessions[id];
      }
      const owner = request.owner;
      state.accounts[owner] ??= { address:owner, created:time, key:null, member:null };
      state.sessions[key] = { owner, expires: time + SESSION_TTL };
      return { address:owner, cookie:'unseal_live=' + secret + '; HttpOnly; SameSite=Strict; Max-Age=43200; Path=/' };
    });
  }
  key(request) {
    const secret=request.headers.cookie?.match(/(?:^|;\s*)unseal_live=([a-f0-9]{64})(?:;|$)/)?.[1];
    return secret ? hash(secret) : null;
  }
  current(request) {
    const session = this.store.snapshot().sessions[this.key(request)];
    return session?.expires > this.now() ? session.owner : null;
  }
  logout(request) {
    const key = this.key(request);
    if (key) this.store.update(state => { delete state.sessions[key]; });
    return 'unseal_live=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
  }
}
