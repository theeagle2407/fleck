import { escapeText as e, formatUnits, parseUnits } from './client.js';
import { fundingAddress, NETWORKS } from './networks.js';
import { artwork, updateArtwork } from './box-art.js';
import { actionForm, button, gate, networkPill, networkSelect, option, statusName } from './views.js';

export function giftStocks(state,mode) {
  const held = state.wallet?.balances ?? [];
  return state.assets.filter(item=>item.chain===state.chain && item.assetClass==='stock' && item.tradeable &&
    (mode==='held' ? held.some(row=>row.id===item.id && Number(row.available)>0) : item.status==='active'));
}
export const giftRecipients=value=>[...new Set(String(value??'').toLowerCase().split(/[\s,]+/).filter(Boolean))];
export function giftSubtotal(state,draft) {
  try {
    const cfg=NETWORKS[state.chain];
    const count=draft.delivery==='wallet'?(giftRecipients(draft.target).length || 1):Number(draft.count);
    if (!Number.isSafeInteger(count) || count<=0) return '';
    const total=draft.lines.reduce((sum,item)=>sum+parseUnits(item.amount,cfg.decimals),0n)*BigInt(count);
    return formatUnits(total,cfg.decimals)+' '+cfg.stable;
  } catch { return ''; }
}
function radio(label,name,value,selected) {
  return `<label class="gift-radio"><input type="radio" name="${name}" value="${e(value)}"${selected===value?' checked':''}>${e(label)}</label>`;
}
function giftLine(item,index,state,choices,mode,removable) {
  const stock=choices.find(row=>row.id===item.asset);
  const amountLabel=mode==='buy'?'Spend per gift ('+NETWORKS[state.chain].stable+')':'Token units per gift';
  return `<div class="gift-line">
    <div class="gift-line-fields">
      <div><span class="gift-caption">Stock</span>${button(stock?stock.symbol+' · '+stock.name:'Choose stock',
        'pick-gift-stock',{id:String(index),className:'secondary gift-stock'})}
        <input type="hidden" name="asset" value="${e(item.asset)}"></div>
      <label>${e(amountLabel)}<input name="amount" inputmode="decimal" required value="${e(item.amount)}" placeholder="0.00"></label>
      ${removable?button('Remove','remove-gift-stock',{id:String(index),className:'quiet-button'}):''}
    </div>
    ${mode==='buy'?`<div class="gift-presets" role="group" aria-label="Suggested amounts">${['1','5','10','25'].map(value=>
      `<button type="button" class="chip" data-action="gift-preset" data-id="${value}"
        aria-pressed="${item.amount===value}">${value}</button>`).join('')}</div>`:
      `<label>Delivery fee limit per gift (${e(stock?.symbol || 'token units')})
        <input name="feeReserve" inputmode="decimal" value="${e(item.feeReserve??'0')}"></label>`}
  </div>`;
}
function giftPreview(draft) {
  return artwork(draft.theme,false,draft.title || 'A gift for you')+
    `<div class="preview-caption"><strong data-preview-title>${e(draft.title || 'A gift for you')}</strong>
    <p data-preview-note${draft.note?'':' hidden'}>${e(draft.note)}</p></div>`;
}

export function giftRecipientPreview(state,draft) {
  const choices=giftStocks(state,draft.mode);
  const symbols=new Set(draft.lines.map(line=>line.asset));
  const assets=choices.filter(asset=>symbols.has(asset.id));
  const title=(draft.title || '').trim() || 'A gift for you';
  return `<h2 id="dialog-title">Recipient preview</h2>
    <div class="gift-recipient-preview">
      ${artwork(draft.theme,false,'Stock gift')}
      <div class="gift-preview-letter">
        ${networkPill(state.chain)}
        <h3>${e(title)}</h3>
        ${draft.note?.trim()?'<p class="gift-preview-message">'+e(draft.note)+'</p>':''}
        <button class="button" type="button" data-action="unwrap-gift-preview" aria-controls="gift-preview-contents">
          Unwrap preview
        </button>
        <section id="gift-preview-contents" class="gift-preview-contents" aria-labelledby="gift-preview-heading" hidden>
          <h4 id="gift-preview-heading" tabindex="-1">Inside the box</h4>
          ${assets.length?`<ul class="list">${assets.map(asset=>`<li class="line">
            <span>${e(asset.name)}</span><strong>${e(asset.symbol)}</strong>
          </li>`).join('')}</ul>`:'<p class="small muted">Choose a stock to fill this box.</p>'}
          ${state.reviewOnly?gate('View a confirmed purchase','receipt','quiet-button'):''}
        </section>
      </div>
    </div>`;
}

export function updateGiftPreview(preview,draft) {
  const title=draft.title || 'A gift for you';
  const stage=preview.querySelector('.gift-art');
  const note=preview.querySelector('[data-preview-note]');
  preview.querySelector('[data-preview-title]').textContent=title;
  note.textContent=draft.note;
  note.hidden=!draft.note;
  return updateArtwork(stage,draft.theme,title)?stage:null;
}
export function giftView(state,draft) {
  const cfg=NETWORKS[state.chain];
  const choices=giftStocks(state,draft.mode);
  const address=draft.delivery==='wallet';
  const roles=(state.giftPlans ?? []).filter(plan=>!plan.recipe);
  return `<section class="gift-page">
    <header class="gift-heading"><h1>Create a gift</h1>${networkSelect(state.chain)}</header>
    <div class="duo gift-layout gift-draft-layout">
      ${actionForm('compose-gift',`
        <section class="gift-section">
          <div class="gift-row-head"><h2>Contents</h2><div class="gift-options" role="group" aria-label="Stock source">
            ${radio('Buy stocks','gift-source','buy',draft.mode)}
            ${radio('Use holdings','gift-source','held',draft.mode)}
          </div></div>
          ${state.catalogFailed?`<div class="gift-catalog-notice"><span>Stock catalog temporarily unavailable.</span>
            ${button('Retry catalog','retry-gift-catalog',{className:'quiet-button'})}</div>`:
            !choices.length?`<p class="hint">${draft.mode==='held'?'No stock holdings on this network. Select Buy stocks to design from the catalog.':'No stocks can be selected on this network right now.'}</p>`:''}
          ${draft.lines.map((line,index)=>giftLine(line,index,state,choices,draft.mode,draft.lines.length>1)).join('')}
          ${button('Add stock','add-gift-stock',{className:'quiet-button',disabled:draft.lines.length>=20})}
        </section>
        <section class="gift-section">
          <div class="gift-row-head"><h2>Delivery</h2><div class="gift-options" role="group" aria-label="Gift delivery">
            ${radio('Claim link','gift-delivery','link',draft.delivery)}
            ${radio('To an address','gift-delivery','wallet',draft.delivery)}
          </div></div>
          ${address?`<label>${state.chain==='solana'?'Recipients’ Ethereum sign-in addresses':'Recipient wallet addresses'}
            <textarea name="target" placeholder="One or more addresses separated by commas" spellcheck="false" required>${e(draft.target)}</textarea></label>`:
            `<label>Number of gifts<input name="count" type="number" min="1" max="1000" required value="${e(draft.count)}"></label>
            <label class="toggle-row"><input type="checkbox" name="requireVerified" ${draft.requireVerified?'checked':''}>Require verified Fleck wallets</label>`}
          ${state.chain==='solana'?'<p class="small muted">The recipient chooses the Solana receiving address when they open the gift.</p>':''}
          ${address?'':`<details${draft.start || draft.end?' open':''}><summary>Schedule link claims (optional)</summary><div class="fields">
            <label>Starts<input type="datetime-local" name="start" value="${e(draft.start)}"></label>
            <label>Ends<input type="datetime-local" name="end" value="${e(draft.end)}"></label>
          </div></details>`}
        </section>
        <section class="gift-section">
          <h2>Wrap</h2><div class="fields">
            <label>Title<input name="title" maxlength="50" value="${e(draft.title)}" placeholder="A gift for you"></label>
            <label>Color<select name="theme" aria-label="Color">${[['cobalt','Indigo'],['moss','Moss'],['coral','Coral'],['lilac','Lilac']]
              .map(([key,value])=>option(key,value,draft.theme)).join('')}</select></label>
          </div>
          <label>Personal message <span class="muted">(optional)</span>
            <textarea name="note" maxlength="160">${e(draft.note)}</textarea></label>
        </section>
        ${draft.mode==='buy'?`<label>Checkout limit in ${cfg.stable} <span class="muted">(optional)</span>
          <input name="maximum" inputmode="decimal" value="${e(draft.maximum)}" placeholder="Maximum including fees"></label>`:''}
        <div class="gift-total"><span>${draft.mode==='buy'?'Stock subtotal':'Payment'}</span>
          <strong id="gift-subtotal">${e(draft.mode==='buy'?giftSubtotal(state,draft) || '—':'Stock holdings')}</strong></div>
        ${state.reviewOnly?'':`<p class="small muted gift-fees">${draft.mode==='buy'?
          'Review the True Markets quote before approving each purchase.':'Unused delivery reserves return to your available balance.'}</p>`}
        <div class="actions gift-actions">${state.reviewOnly?
          button('Preview gift','preview-gift',{className:'button gift-submit'})+gate('View a confirmed purchase','receipt','secondary'):
          `<button type="submit" class="button gift-submit">Review gift</button>
          ${button('Preview gift','preview-gift',{className:'secondary'})}
          ${state.address && state.available && draft.mode==='buy'?gate('Add funds','fund','secondary'):''}`}</div>
        <p class="form-status" role="status"></p>`)}
      <aside id="gift-preview" class="preview gift-preview" aria-label="Gift preview">${giftPreview(draft)}</aside>
    </div>
    ${roles.length?`<section class="gift-resume"><h2>Continue a gift</h2><ul class="list">${roles.map(plan=>
      `<li class="line"><strong>${e(plan.title)}</strong>${gate('Resume checkout','gift-checkout/'+plan.id,'secondary')}</li>`).join('')}</ul></section>`:''}
  </section>`;
}
export function afterDeliveryReserve(filled,reserve,decimals) {
  try {
    const net=parseUnits(filled,decimals)-parseUnits(reserve || '0',decimals,true);
    return net>0n?formatUnits(net,decimals):'';
  } catch { return ''; }
}
export function sealReview(approval,basket) {
  const amounts=approval.delivery;
  return `<h2 id="dialog-title">${basket?'Seal your boxes':'Seal your gift'}</h2>
    ${amounts.length?`<dl class="gift-breakdown">
      <div><dt>They receive per box</dt><dd>${amounts.map(({symbol,qty})=>
        `<strong>${e(qty)} ${e(symbol)}</strong>`).join('')}</dd></div>
      <div><dt>Delivery fee per box</dt><dd>${amounts.map(({symbol,feeReserve,quotedFee})=>
        `<span><strong>${quotedFee==null?'Up to ':''}${e(quotedFee??feeReserve)} ${e(symbol)}</strong>
          ${quotedFee==null?'':`<span class="meta">Current quote · Limit ${e(feeReserve)} ${e(symbol)}</span>`}</span>`).join('')}</dd></div>
    </dl>`:''}
    <p class="small muted">Fleck checks the fee when the box opens. Any unused allowance returns to your balance.</p>
    ${button('Approve in wallet','approve-seal',{id:approval.id})}
    <p class="form-status" role="status"></p>`;
}
function checkoutEditor(plan) {
  const symbol=NETWORKS[plan.chain].stable;
  return `<details class="checkout-details"><summary>${plan.recipe?'Edit quantity and limit':'Edit amounts'}</summary>
    ${actionForm('edit-checkout',`
      ${plan.recipe?`<label>Number of boxes<input type="number" name="count" min="1" max="100" value="${e(plan.count)}" required></label>`:
        plan.items.map(item=>`<label>${e(item.listing.symbol)} per gift (${e(symbol)})
          <input name="${e(item.listing.id)}" value="${e(item.perBox)}" inputmode="decimal" required></label>`).join('')}
      <label>Checkout limit (${e(symbol)})<input inputmode="decimal" name="maximum"
        value="${e(plan.maximum)}" placeholder="Optional"></label>
      <button type="submit" class="secondary">Save amounts</button><p class="form-status" role="status"></p>
    `,{id:plan.id})}
  </details>`;
}
function sealFields(state,plan) {
  const reserves=state.deliveryReserves?.[plan.id]??{};
  const amounts=plan.items.map(({listing,unitsPerBox})=>{
    const reserve=reserves[listing.id]??'0';
    return {listing,unitsPerBox,reserve,net:afterDeliveryReserve(unitsPerBox,reserve,listing.decimals)};
  });
  return actionForm('seal-gift',`<fieldset class="checkout-delivery" data-seal-kind="${plan.recipe?'basket':'gift'}">
    <legend>Delivery</legend>
    <dl class="gift-breakdown">
      <div><dt>They receive${plan.count>1?' per box':''}</dt><dd>${amounts.map(({listing,net})=>
        `<strong data-net-gift="${e(listing.id)}">${net?e(net)+' '+e(listing.symbol):'Adjust fee limit'}</strong>`).join('')}</dd></div>
      <div><dt>Delivery fee limit${plan.count>1?' per box':''}</dt><dd>${amounts.map(({listing,reserve,net})=>
        `<strong data-max-fee="${e(listing.id)}">${net?e(reserve.trim()||'0')+' '+e(listing.symbol):'—'}</strong>`).join('')}</dd></div>
    </dl>
    <details class="delivery-options">
      <summary>Set delivery fee limit</summary>
      <p class="small muted">Set the most each box can use for delivery, in stock units. The fee is checked at opening.</p>
      ${amounts.map(({listing,unitsPerBox,reserve})=>
        `<label>${e(listing.symbol)} fee limit
          <input name="${e(listing.id)}" inputmode="decimal" value="${e(reserve)}" data-fee-reserve
            data-filled="${e(unitsPerBox)}" data-precision="${listing.decimals}" data-symbol="${e(listing.symbol)}"></label>`).join('')}
    </details>
    <div class="delivery-quote" data-delivery-quote hidden>
      <span data-delivery-message></span>
      ${button('Use quoted fee','use-delivery-quote',{className:'secondary'})}
    </div>
    <button type="submit" class="button">Review delivery</button>
    <p class="form-status" role="status"></p>
  </fieldset>`,{id:plan.id});
}
export function giftCheckoutView(state,plan) {
  const cfg=NETWORKS[plan.chain];
  const balance=state.wallet?.balances.find(item=>item.chain===plan.chain && item.symbol===cfg.stable)?.available ?? '0';
  const active=plan.status==='open';
  const next=plan.items.find(item=>item.status!=='complete');
  const basket=Boolean(plan.recipe);
  const pendingFee=plan.fee && plan.fee.status!=='complete';
  const purchasesConfirmed=!next && !pendingFee;
  const settling=['pending','submitting','unknown'];
  const pending=plan.items.some(item=>settling.includes(item.status)) || settling.includes(plan.fee?.status);
  const canCancel=!pending && plan.fee?.status!=='complete';
  const stockList=`<ul class="list">${plan.items.map(item=>`<li class="line"><span><strong>${e(item.listing.symbol)}</strong>
    <span class="meta">${e(item.explorer ? item.received+' units filled' : item.perBox+' '+cfg.stable+' per '+(basket?'box':'gift'))}</span></span>
    <span>${item.explorer?`<a class="quiet-button" href="${e(item.explorer)}" target="_blank" rel="noopener noreferrer">Receipt</a>`:
      e(['unquoted','failed','ready'].includes(item.status)?item.spend+' '+cfg.stable:statusName(item.status))}</span></li>`).join('')}</ul>`;
  return `<section class="gift-page">
    <header class="gift-heading"><h1>${e(plan.title)}</h1></header>
    <div class="duo gift-layout">
      <div>
        <div class="gift-row-head"><h2>${basket?'Basket checkout':'Gift checkout'}</h2><span class="small">${plan.count} ${basket?(plan.count===1?'box':'boxes'):(plan.count===1?'gift':'gifts')} · ${e(cfg.name)}</span></div>
        ${purchasesConfirmed?`<details class="checkout-receipts"><summary>Purchase receipts</summary>${stockList}</details>`:stockList}
        <div class="gift-total"><span>${purchasesConfirmed?'You approved up to':basket?'Asset subtotal':'Stock subtotal'}</span>
          <strong>${e(purchasesConfirmed?plan.approvedDebit:plan.total)} ${e(cfg.stable)}</strong></div>
        ${plan.maximum?`<p class="small muted">Checkout limit ${e(plan.maximum)} ${e(cfg.stable)}</p>`:''}
        ${plan.fee?`<p class="small">Creator fee <strong>${e(plan.fee.amount)} ${cfg.stable}</strong>
          ${plan.fee.explorer?`<a class="quiet-button" href="${e(plan.fee.explorer)}" target="_blank" rel="noopener noreferrer">Receipt</a>`:''}</p>`:''}
        ${active?`
          ${next || pendingFee?`<p class="small muted">Available to spend <strong>${e(balance)} ${e(cfg.stable)}</strong></p>`:''}
          ${next && plan.items.filter(item=>item.status!=='complete').length>1?
            '<p class="small muted">Fleck checks the remaining stock quotes before this approval. Quotes refresh as you proceed.</p>':''}
          ${plan.editable?checkoutEditor(plan):''}
          ${purchasesConfirmed?sealFields(state,plan):''}
          <div class="actions">${next || pendingFee?button(pending?'Check order status':next?'Review purchase':'Review creator fee','buy-gift-next',{id:plan.id}):''}
          ${next || pendingFee?gate(fundingAddress(state.wallet,plan.chain)?'Add funds':'Set up funding','fund','secondary'):''}
          ${canCancel?button('Cancel checkout','cancel-gift',{id:plan.id,className:'quiet-button'}):''}</div>
          <p id="gift-checkout-status" class="form-status" role="status"></p>`:
          plan.boxes?`<p>${plan.boxes.length} sealed ${plan.boxes.length===1?'box':'boxes'} in your wallet.</p>${button('View your boxes','view-boxes')}`:
            plan.offer?gate('View gift','offer/'+plan.offer):basket?gate('Browse baskets','baskets'):gate('Create a gift','gifts/new')}
      </div>
      <aside class="preview gift-preview">${giftPreview(plan)}</aside>
    </div>
  </section>`;
}
