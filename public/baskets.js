import { escapeText as e, parseUnits, formatUnits, shortAddress } from './client.js';
import { NETWORKS, settlementAddress } from './networks.js';
import { artwork, boxWraps } from './box-art.js';
import { allocateBasketPrice, basketCreatorFee, BASKET_BOX_LIMIT, BASKET_ASSET_LIMIT, CREATOR_PERCENT } from './basket-rules.js';
import { actionForm, button, gate, head, networkPill, networkSelect, option } from './views.js';

const mixColors=['#56449b','#718d70','#b9775b','#bd98cf','#829bc5','#c4a265'];

export function basketChoices(state) {
  const cfg=NETWORKS[state.chain];
  const choices=state.assets.filter(item=>item.chain===state.chain && item.tradeable && item.status==='active' &&
    !settlementAddress(item.chain,item.address,cfg.stableAddress))
    .map(item=>({...item,label:item.symbol+' · '+item.name}));
  const counts=new Map();
  for (const item of choices) counts.set(item.label,(counts.get(item.label)??0)+1);
  return choices.map(item=>counts.get(item.label)>1?{...item,label:item.label+' · '+item.id.slice(0,8)}:item);
}

export function findBasketAsset(choices,value) {
  const key=value.trim().toLowerCase();
  if (!key) return null;
  const matches=choices.filter(item=>[item.symbol,item.label,item.id].some(entry=>entry.toLowerCase()===key));
  return matches.length===1?matches[0]:null;
}
function basketRow(item,index,removable) {
  return `<div class="basket-row">
    <label>Asset ${index+1}<input name="asset" list="basket-catalog" placeholder="Search ticker or name" value="${e(item.asset)}" required></label>
    <label>Weight (%)<input name="weight" type="number" min="1" max="100" value="${e(item.weight)}" required></label>
    ${removable?button('Remove','remove-basket-asset',{id:String(index),className:'quiet-button'}):''}
  </div>`;
}
export function basketWeight(draft) {
  return draft.items.reduce((total,item)=>total+(Number(item.weight)||0),0);
}
function mixBar(items) {
  return `<div class="mix-chart" aria-hidden="true">${items.map(({weight},index)=>
    `<i style="--w:${weight}%;--color:${mixColors[index%mixColors.length]}"></i>`).join('')}</div>`;
}
export function basketPreview(state,draft,choices=basketChoices(state)) {
  const cfg=NETWORKS[state.chain];
  const heading='<h2>Inside each box</h2>';
  const hint=message=>heading+`<p class="small muted">${message}</p>`;
  const items=draft.items.map(row=>({listing:findBasketAsset(choices,row.asset),weight:Number(row.weight)}));
  if (items.some(item=>!item.listing)) return hint('Choose an asset for each row.');
  if (new Set(items.map(item=>item.listing.id)).size!==items.length) return hint('Choose a different asset in each row.');
  if (basketWeight(draft)!==100 || items.some(({weight})=>!Number.isInteger(weight) || weight<1 || weight>100)) {
    return hint('Set positive weights that total 100%.');
  }
  let price;
  try { price=parseUnits(draft.price.trim(),cfg.decimals); }
  catch { return hint('Enter a valid price to see each allocation.'); }
  const amounts=allocateBasketPrice(price,items.map(item=>item.weight));
  if (amounts.some(amount=>amount===0n)) return hint('Raise the price to give each asset a nonzero allocation.');
  return heading+`${mixBar(items)}<ul class="list">${items.map((item,index)=>
    `<li class="line"><span><strong>${e(item.listing.symbol)}</strong><span class="meta">${item.weight}%</span></span>
      <strong class="number">${formatUnits(amounts[index],cfg.decimals)} ${e(cfg.stable)}</strong></li>`).join('')}</ul>`;
}

export function basketComposer(state,draft) {
  const choices=basketChoices(state);
  const weight=basketWeight(draft);
  return `<section class="gift-page">
    <header class="gift-heading"><h1>Create a basket</h1>${networkSelect(state.chain)}</header>
    <div class="duo gift-layout">
      ${actionForm('create-basket',`
        <section class="gift-section"><div class="gift-row-head"><h2>Box mix</h2><span id="basket-weight"
          class="basket-weight${weight===100?' complete':''}" role="status">${weight}% allocated</span></div>
          <datalist id="basket-catalog">${choices.map(item=>option(item.label,item.label)).join('')}</datalist>
          <div id="basket-components">${draft.items.map((item,index)=>basketRow(item,index,draft.items.length>2)).join('')}</div>
          ${button('Add asset','add-basket-asset',{className:'quiet-button',disabled:draft.items.length>=BASKET_ASSET_LIMIT})}
        </section>
        <section class="gift-section"><div class="fields">
          <label>Basket name<input name="title" id="basket-title" value="${e(draft.title)}" maxlength="50" required></label>
          <label>Price per box (${NETWORKS[state.chain].stable})<input name="price" value="${e(draft.price)}" placeholder="0.00" inputmode="decimal" required></label>
        </div>
        <label>Description <span class="muted">(optional)</span><textarea id="basket-note" name="note" maxlength="160">${e(draft.note)}</textarea></label>
        <label>Wrap<select id="basket-theme" name="theme">${boxWraps.map(theme=>option(theme,theme[0].toUpperCase()+theme.slice(1),draft.theme)).join('')}</select></label>
        ${state.chain==='solana'?`<label>Solana wallet for creator fees<input name="payout" value="${e(draft.payout)}" spellcheck="false" required></label>`:''}
        </section>
        <p class="small muted">Earn ${CREATOR_PERCENT}% of the box price in ${NETWORKS[state.chain].stable} when another wallet buys your basket.</p>
        ${state.reviewOnly?gate('View a confirmed purchase','receipt'):
          '<button class="button gift-submit" type="submit">Publish basket</button>'}<p class="form-status" role="status"></p>`)}
      <aside id="basket-preview" class="preview gift-preview">
        ${artwork(draft.theme,false,draft.title||'Basket')}
        <div id="basket-mix-preview" class="preview-caption basket-mix-preview">${basketPreview(state,draft,choices)}</div>
      </aside>
    </div>
  </section>`;
}

export function basketsView(state) {
  const rows=state.basketRecipes.filter(row=>!state.basketPrice || Number(row.price)<=Number(state.basketPrice));
  rows.sort((a,b)=>state.basketSort==='price'?Number(a.price)-Number(b.price):
    state.basketSort==='popular'?b.sold-a.sold:b.time-a.time);
  const legacy=state.offers.filter(row=>row.kind==='basket' && (row.mine || row.status==='available'));
  const filters=`<div class="basket-filters">
    <label>Sort<select id="basket-sort">${[['latest','Latest'],['price','Lowest price'],['popular','Most boxes bought']].map(
      ([key,label])=>option(key,label,state.basketSort)).join('')}</select></label>
    <label>Price<select id="basket-price">${[['','Any price'],['1','Up to 1'],['5','Up to 5'],['20','Up to 20']].map(
      ([key,label])=>option(key,label,state.basketPrice)).join('')}</select></label></div>`;
  const card=row=>`<article class="tile basket-tile">${artwork(row.theme,false,row.title)}<div class="tile-body">
    <div class="action-row">${networkPill(row.chain)}<span class="small muted">${row.items.length} assets</span></div>
    <h2>${e(row.title)}</h2><p class="basket-maker">by ${e(shortAddress(row.owner))}</p>
    <p class="basket-symbols">${row.items.slice(0,3).map(item=>e(item.listing.symbol)).join(' · ')}${row.items.length>3?' +'+(row.items.length-3):''}</p>
    <div class="basket-card-foot"><span>${e(row.price)} ${NETWORKS[row.chain].stable}</span>${gate('View basket','basket/'+row.id,'secondary')}</div>
  </div></article>`;
  return head('Baskets','Buy a mix of stocks and tokens in a sealed box.',gate('Create a basket','baskets/new'))+filters+
    (rows.length?`<div class="gallery">${rows.map(card).join('')}</div>`:
      `<p class="zero">${state.basketRecipes.length?'No baskets match this price.':'Published baskets will appear here.'}</p>`)+
    (legacy.length?`<section class="band"><h2>Stocked baskets</h2><ul class="list">${legacy.map(row=>
      `<li class="line"><strong>${e(row.title)}</strong>${gate(row.mine?'Manage':'View basket','offer/'+row.id,'secondary')}</li>`).join('')}</ul></section>`:'')+
    (state.giftPlans.some(plan=>plan.recipe)?`<section class="band"><h2>Continue checkout</h2><ul class="list">${state.giftPlans.filter(plan=>plan.recipe).map(plan=>
      `<li class="line"><strong>${e(plan.title)}</strong>${gate('Resume checkout','gift-checkout/'+plan.id,'secondary')}</li>`).join('')}</ul></section>`:'');
}

export function basketCosts(row,count,address) {
  const cfg=NETWORKS[row.chain];
  const valid=Number.isSafeInteger(count) && count>=1 && count<=BASKET_BOX_LIMIT;
  const format=units=>formatUnits(units,cfg.decimals)+' '+cfg.stable;
  const batch=amount=>parseUnits(amount,cfg.decimals)*BigInt(count);
  const subtotal=valid?batch(row.price):0n;
  const creator=address===row.owner?0n:basketCreatorFee(subtotal);
  return {
    orders:row.items.map(item=>valid?format(batch(item.perBox)):'—'),
    subtotal:valid?format(subtotal):'—',
    creator:valid?format(creator):'—',
    total:valid?format(subtotal+creator):'—'
  };
}

export function basketView(state,row) {
  const cfg=NETWORKS[row.chain];
  const quantity=state.homeOffer===row.id?state.homeCount:1;
  const mine=state.address===row.owner;
  const costs=basketCosts(row,quantity,state.address);
  return head(row.title,row.note,gate('Browse baskets','baskets','secondary'))+`<div class="duo basket-detail">
    <div>
      <section class="panel"><div class="spread"><h2>Inside each box</h2>${networkPill(row.chain)}</div>
        <p class="small muted">by ${e(shortAddress(row.owner))} · ${row.sold} sold</p>
        ${mixBar(row.items)}
        <ul class="list basket-assets">${row.items.map((item,index)=>`<li class="line">
          <span><strong>${e(item.listing.symbol)}</strong><span class="meta">${e(item.listing.name)}</span></span>
          <span class="basket-asset-cost"><span class="meta">${item.weight}% · ${e(item.perBox)} ${cfg.stable} per box</span>
            <strong class="number" data-basket-order>${e(costs.orders[index])}</strong><span class="meta">Batch order</span></span>
        </li>`).join('')}</ul>
      </section>
      ${actionForm('buy-basket',`<fieldset class="panel basket-purchase">
        <label>Number of boxes<input id="basket-count" name="count" type="number" min="1" max="${BASKET_BOX_LIMIT}" value="${quantity}" required></label>
        <div class="action-row basket-quantities" role="group" aria-label="Box quantities">${[1,5,10,25,50,100].map(count=>
          `<button type="button" data-action="basket-count" data-id="${count}" class="chip${count===quantity?' active':''}"
            aria-pressed="${count===quantity}">${count}</button>`).join('')}</div>
        <dl class="gift-breakdown basket-costs">
          <div><dt>Asset subtotal</dt><dd id="basket-subtotal">${e(costs.subtotal)}</dd></div>
          ${mine?'':`<div><dt>Creator fee · ${CREATOR_PERCENT}%</dt><dd id="basket-creator">${e(costs.creator)}</dd></div>`}
        </dl>
        <div class="gift-total basket-total"><span>Before Gateway fees</span><strong id="basket-total" role="status">${e(costs.total)}</strong></div>
        <label>Checkout limit in ${cfg.stable} <span class="muted">(optional)</span><input name="maximum" inputmode="decimal"
          value="${e(state.basketBudgets[row.id])}" placeholder="Maximum including fees"></label>
        <button class="button" type="submit">${state.address?'Review boxes':'Connect wallet'}</button>
        ${button('Copy basket link','copy-link',{id:'basket/'+row.id,className:'secondary'})}
        <p class="form-status" role="status"></p></fieldset>`,{id:row.id})}
    </div><aside class="preview">${artwork(row.theme,false,row.title)}</aside>
  </div>`;
}
