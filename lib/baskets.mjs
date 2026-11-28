import { amount, check, decimal, field, network, token, whole } from './domain.mjs';
import { destination } from './gateway.mjs';
import { authorizationText, matchesSignature } from './wallets.mjs';
import { NETWORKS, settlementAddress } from '../public/networks.js';
import { allocateBasketPrice, BASKET_ASSET_LIMIT, CREATOR_PERCENT } from '../public/basket-rules.js';
import { boxWraps } from '../public/box-art.js';

export class Baskets {
  constructor(store,trading,now) {
    this.store=store;
    this.trading=trading;
    this.now=now;
  }

  list(state=this.store.snapshot()) {
    return Object.values(state.basketRecipes??{}).sort((a,b)=>b.time-a.time);
  }

  get(id) {
    const recipe=this.store.snapshot().basketRecipes?.[id];
    check(recipe,'This basket is unavailable.',404);
    return recipe;
  }

  async draft(owner,body,origin) {
    const chain=network(body.chain);
    const cfg=NETWORKS[chain];
    const title=field(body.title,'basket name',50);
    const price=decimal(amount(body.price,cfg.decimals,'price per box'));
    const theme=boxWraps.includes(body.theme)?body.theme:'cobalt';
    const note=field(body.note||'','description',160,true);
    const payout=chain==='solana'?destination(chain,body.payout):owner;
    check(Array.isArray(body.items) && body.items.length>=2 && body.items.length<=BASKET_ASSET_LIMIT &&
      body.items.every(item=>typeof item?.asset==='string') &&
      new Set(body.items.map(item=>item.asset)).size===body.items.length,'Choose 2 to 20 distinct assets.');
    const items=await Promise.all(body.items.map(async item=>{
      const listing=await this.trading.resolve(chain,item.asset);
      check(listing.tradeable && listing.status==='active' &&
        !settlementAddress(chain,listing.address,cfg.stableAddress),'Choose an active asset other than the settlement token.');
      return {listing,weight:whole(item.weight,1,100,'Basket weight')};
    }));
    check(items.reduce((total,item)=>total+item.weight,0)===100,'Basket weights must total 100%.');

    const precision=10n**BigInt(18-cfg.decimals);
    const allocations=allocateBasketPrice(amount(price,cfg.decimals)/precision,items.map(item=>item.weight));
    check(allocations.every(value=>value>0n),'Raise the box price so each asset has a nonzero allocation.');
    items.forEach((item,index)=>{ item.perBox=decimal(allocations[index]*precision); });

    const id=token(20);
    const now=this.now();
    const expires=now+5*60000;
    const recipe={id,owner,chain,title,price,theme,note,payout,items,sold:0,time:now};
    const message=authorizationText(origin,owner,'Publish a Fleck basket',[
      title,'Network: '+cfg.name,'Price per box: '+price+' '+cfg.stable,
      ...items.map(({listing,weight})=>weight+'% '+listing.symbol+' ('+listing.id+')'),
      'Creator fee on purchases by other wallets: '+CREATOR_PERCENT+'% to '+payout,
      'This approval publishes the basket recipe.'
    ],id,expires);
    this.store.update(state=>{
      state.basketDrafts??={};
      for (const [key,draft] of Object.entries(state.basketDrafts)) {
        if (draft.expires<=now) delete state.basketDrafts[key];
      }
      state.basketDrafts[id]={recipe,message,expires};
    });
    return {id,message,expires};
  }

  publish(owner,id,signature) {
    return this.store.update(state=>{
      state.basketRecipes??={};
      const existing=state.basketRecipes[id];
      if (existing?.owner===owner) return existing;
      const draft=state.basketDrafts?.[id];
      check(draft?.recipe.owner===owner && draft.expires>this.now() && matchesSignature(owner,draft.message,signature),
        'Approve this basket in the connected wallet.',403);
      const recipe={...draft.recipe,time:this.now()};
      state.basketRecipes[id]=recipe;
      delete state.basketDrafts[id];
      return recipe;
    });
  }
}
