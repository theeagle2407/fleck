import { DurableObject } from 'cloudflare:workers';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { createApi, errorReply } from '../lib/api.mjs';
import { Gateway, gatewayCredentials } from '../lib/gateway.mjs';
import { CloudStore, unsealSeed } from './state.mjs';

export class FleckState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.location = new AsyncLocalStorage();
    const config = gatewayCredentials(JSON.parse(env.GATEWAY_ORGANIZATION_KEY), env.GATEWAY_VAULT_KEY);
    const binding = createHash('sha256').update(config.vault).digest('hex');
    const store = new CloudStore(ctx.storage, binding, () =>
      unsealSeed(this.constructor.seed, config.vault)
    );
    const gateway = new Gateway(config, (...args) => fetch(...args));
    gateway.visitorCountry = () => this.location.getStore() || 'XX';
    this.dispatch = createApi({ store, gateway, fetchReceipt: (...args) => fetch(...args) });
  }
  async fetch(request) {
    try {
      const url = new URL(request.url);
      return await this.location.run(request.headers.get('x-fleck-edge-country'), () =>
        this.dispatch({
          method: request.method,
          headers: Object.fromEntries(request.headers),
          stream: request.body,
          origin: url.origin,
          url,
          secure: true
        })
      );
    } catch (error) {
      return errorReply(error);
    }
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Page unavailable.', { status: 404 });
    const headers = new Headers(request.headers);
    headers.set('x-fleck-edge-country', request.cf?.country || 'XX');
    const instance = env.FLECK_STATE.getByName('fleck-live');
    return instance.fetch(new Request(request, { headers }));
  }
};
