import { escapeText as e, shortAddress } from './client.js';
import { fundingAddress, NETWORKS, settlementAddress } from './networks.js';
import { artwork, boxWraps } from './box-art.js';

export const labels = { gift:'Gift', mystery:'Mystery box', basket:'Basket', campaign:'Campaign' };
const swatches = ['#dfe8d6','#ede0d8','#e5e0f4','#e1e7f3','#eee6ca','#e4e5dc'];
const date = value => new Date(value).toLocaleString(undefined,{dateStyle:'medium', timeStyle:'short'});
export const statusName = status => ({
  scheduled:'Scheduled', available:'Available', closed:'Closed', filled:'Fully claimed',
  ready:'Awaiting approval', preparing:'Preparing', submitting:'Submitting', pending:'Confirming',
  unknown:'Confirming', complete:'Confirmed', failed:'Failed', sealed:'Sealed', opening:'Opening', opened:'Delivered'
}[status] || status);

const mark = '<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
export const brand = () => '<a class="brand" href="#home" aria-label="Fleck home">'+mark+'Fleck</a>';
export const gate = (label, route, style = 'button') => `<a class="${style}" href="#${e(route)}" data-go="${e(route)}">${e(label)}</a>`;
export const button = (label, action, opt = {}) =>
  `<button class="${opt.className || 'button'}" type="button" data-action="${action}"${opt.id ? ' data-id="'+e(opt.id)+'"' : ''} ${opt.disabled?'disabled':''}>${e(label)}</button>`;
export const actionForm = (name, html, opt = {}) => `<form data-form="${name}"${opt.id ? ' data-id="'+e(opt.id)+'"' : ''}>${html}</form>`;
const submit = (label, style='button') => `<button class="${style}" type="submit">${e(label)}</button>`;
export const note = (text, style='zero') => `<p class="${style}">${e(text)}</p>`;
export const head = (title, about='', controls='') =>
  `<div class="page-head spread"><div><h1>${e(title)}</h1>${about ? '<p>'+e(about)+'</p>' : ''}</div>${controls}</div>`;
export const option = (value,label,selected) => `<option value="${e(value)}"${value===selected?' selected':''}>${e(label)}</option>`;
export const networkPill = chain => `<span class="pill network-pill"><i style="--network:${NETWORKS[chain].color}"></i>${NETWORKS[chain].name}</span>`;
const panel = (title,html,extra='') => `<section class="panel ${extra}"><h2>${e(title)}</h2>${html}</section>`;
export const networkSelect = chain => `<select id="network-select" aria-label="Network">${Object.entries(NETWORKS).map(([key,item])=>option(key,item.name,chain)).join('')}</select>`;
const field = (label,name,extra='') => `<label>${label}<input name="${name}" ${extra}></label>`;
const walletAddress = address => `<span class="address">${e(address)}</span>`;
const chainOf = chain => NETWORKS[chain].name;
const stock = symbol => `<span class="icon-stock" style="--stock:${swatches[(symbol.charCodeAt(0)||0)%swatches.length]}">${e(symbol.slice(0,5))}</span>`;
const explorer = url => url ? `<a class="quiet-button" rel="noopener noreferrer" target="_blank" href="${e(url)}">View transaction</a>` : '';
const activityLink = id => '<a class="quiet-button" href="#box/'+e(id)+'">View box →</a>';

export function header(route, address, name, reviewOnly=false) {
  const links = [['gifts/new','Gift'],['baskets','Basket'],['trade','Swap'],['campaigns','Campaigns'],
    ['rewards','Rewards'],['faq','FAQ'],['about','About']];
  const more = [['stocks','Stocks'],['vault','Vault'],['leaderboard','Leaderboard'],['learn','Learn'],['partner','Partner'],['verify','Verify']];
  const page = route.split('/')[0];
  const current = {basket:'baskets',swap:'trade',help:'faq'}[page]??page;
  const connectRoute=['offer','box','trade','swap'].includes(page) ||
    ['gifts/new','baskets/new','campaigns/new'].includes(route)?route:'wallet';
  const navLink=([key,label])=>`<a class="nav-link" href="#${key}"${current===key.split('/')[0]?' aria-current="page"':''}>${label}</a>`;
  return `<div class="top-inner">${brand()}<nav aria-label="Main navigation">${links.map(navLink).join('')}</nav><div class="header-actions">
    ${reviewOnly?'<a href="#receipt" class="wallet-link">Purchase receipt</a>':
      address?'<a href="#wallet" data-go="wallet" class="wallet-link connected">'+
        '<span class="dot"></span><span>'+e(shortAddress(address))+'</span><small>'+e(name)+'</small></a>':
        '<a href="#'+e(connectRoute)+'" data-action="connect-page" data-id="'+e(connectRoute)+'" class="wallet-link">Connect wallet</a>'}
    <details class="header-more"><summary aria-label="More pages"><span aria-hidden="true">⋯</span></summary>
      <div class="more-links" aria-label="More pages">${more.map(navLink).join('')}</div></details></div></div>`;
}
export const footer = () => `<div class="footer-inner">${brand()}<div class="footer-links">
  <a href="#stocks">Stocks</a><a href="#learn">Learn</a><a href="#faq">FAQ</a><a href="#about">About</a></div>
  <span>Execution by True Markets</span></div>`;
export function connectPage(route) {
  return head('Connect your wallet')+
    `<section class="panel compact"><p>Choose a browser wallet to continue.</p>${gate('Connect wallet',route)}</section>`;
}

export function swapBalance(state,selected) {
  if (state.reviewOnly || !state.available) return '';
  if (!state.address) return note('Connect your wallet to see your trading balance.','small muted');
  const refresh=button('Refresh balance','refresh-swap-balance',{className:'quiet-button'});
  if (state.walletError) return note('Trading balance temporarily unavailable.','small muted')+refresh;
  if (!state.wallet) return note('Reading your trading balance…','small muted');
  if (!fundingAddress(state.wallet,state.chain)) return note('Set up funding to trade on this network.','small muted');
  const buy=state.side==='buy';
  const cfg=NETWORKS[state.chain];
  const listing=buy?state.assets.find(asset=>asset.chain===state.chain && settlementAddress(state.chain,asset.address,cfg.stableAddress)):selected;
  if (!listing) return '';
  const available=state.wallet.balances.find(row=>row.chain===state.chain && row.id===listing.id)?.available??'0';
  return `<div class="swap-balance-row"><span>${buy?'Available to spend':'Available to sell'}</span>
    <strong>${e(available)} ${e(buy?cfg.stable:listing.symbol)}</strong>${refresh}</div>`;
}
export function tradeView(state, selected, listings, draft) {
  const cfg = NETWORKS[state.chain];
  const buy = state.side==='buy';
  const unavailable = !state.available;
  return head('Swap', 'Trade tokenized stocks through True Markets.', networkSelect(state.chain))+
    `<div class="duo trade-layout">
    ${panel('Order',`
      <div class="segmented" role="group" aria-label="Order side">${['buy','sell'].map(side=>
        `<button type="button" data-action="${side}-side" class="chip${side===state.side?' active':''}"
          aria-pressed="${side===state.side}">${side==='buy'?'Buy':'Sell'}</button>`).join('')}</div>
      ${actionForm('trade', `
        <label>Stock<select id="trade-asset" name="asset" required>${listings.length?listings.map(item=>
          option(item.id,item.symbol+' · '+item.name,selected?.id)).join(''):'<option value="">No matching stock listings</option>'}</select></label>
        ${selected?'<p class="quote small" id="reference">Loading reference price…</p>':'<p class="quote small" id="reference">Select a stock to see a reference price.</p>'}
        <div id="swap-balance" aria-live="polite">${swapBalance(state,selected)}</div>
        ${field(buy?'Order size ('+cfg.stable+')':'Quantity to sell','amount',
          'value="'+e(draft.amount)+'" required inputmode="decimal" placeholder="0.00"')}
        ${buy?`<details class="swap-limit"${draft.limit?' open':''}><summary>Set a spend limit</summary>
          ${field('Maximum total ('+cfg.stable+')','limit','value="'+e(draft.limit)+'" inputmode="decimal" placeholder="Including fees"')}
        </details>`:''}
        <p class="small muted">Settles to your True Markets balance on ${e(chainOf(state.chain))}.</p>
        ${state.reviewOnly?gate('View a confirmed order','receipt','secondary'):
          unavailable?note('Gateway setup required to place orders.','hint'):submit('Review '+state.side)}
        <div class="form-status" role="status"></div>
      `)}
      ${state.reviewOnly?'':`<div class="action-row rule">${gate('Add funds','fund','secondary')}${gate('Withdraw','send','secondary')}${gate('Bridge','bridge','quiet-button')}</div>`}
      ${state.returnTo ? gate('Continue '+state.returnLabel,state.returnTo,'quiet-button') : ''}
    `,'trade-form')}
    ${panel('Markets',`
      <label class="search-label">Search stocks<input type="search" id="market-search" value="${e(state.swapSearch)}" placeholder="Symbol or company" autocomplete="off"></label>
      <div class="market-list" id="market-list" aria-label="Stock listings"></div>
    `,'market-panel')}</div>`;
}
export function marketRows(assets,query,selected,chain,take=60,action='select-asset') {
  const search = query.trim().toLowerCase();
  const matching = assets.filter(item=>item.chain===chain && item.assetClass==='stock' && item.tradeable &&
    (item.symbol+' '+item.name+' '+(item.issuer || '')).toLowerCase().includes(search));
  if (!matching.length) return note('No matching stocks on this network.');
  return `<p class="small muted market-count">${matching.length} stock listings</p><div class="list market-items">${matching.slice(0,take).map(item=>
    `<button type="button" class="line asset-choice${selected===item.id?' active':''}" data-action="${action}" data-id="${e(item.id)}" aria-pressed="${selected===item.id}">
      <span class="identity">${stock(item.symbol)}<span><strong>${e(item.symbol)}</strong><span class="meta">${e(item.name)}</span></span></span>
      ${item.status==='sell_only'?'<span class="meta">Sell only</span>':'<span class="arr" aria-hidden="true"></span>'}</button>`).join('')}</div>` +
    (matching.length>take?button('Show more','more-'+action,{className:'secondary'}):'');
}
export function tradeReview(record) {
  const verb = record.purpose==='basket-fee'?'creator fee':record.purpose==='checkout'?'Purchase':record.side==='transfer'?'Send':record.side==='buy'?'Buy':'Sell';
  const giftPurchase=record.purpose==='gift-buy';
  const swap=record.purpose==='trade';
  const buy=record.side==='buy';
  const debit=record.batch?'This approval · Up to':giftPurchase || swap && buy?'You pay up to':swap?'Stock debit up to':'Maximum debit';
  const receipt=giftPurchase?'Estimated stock bought':swap?'Estimated '+(buy?'stock received':'proceeds'):'Estimated receipt';
  return `<h2 id="dialog-title">Review ${e(verb.toLowerCase())}</h2>
  <div class="review-grid${swap || record.batch?' swap-review':''}">
    <div><span>Network</span><strong>${e(chainOf(record.chain))}</strong></div>
    <div><span>Asset</span><strong>${e(record.listing.symbol)}</strong></div>
    <div><span>${debit}</span><strong>${e(record.debit)} ${e(record.denomination)}</strong></div>
    <div><span>${giftPurchase?'Purchase fee':'Quoted fee'}</span><strong>${e(record.fee)} ${e(record.feeAsset)}</strong></div>
    ${record.estimated?`<div><span>${receipt}</span><strong>${e(record.estimated)} ${e(record.receive)}</strong></div>`:''}
    ${record.to?`<div><span>Receiving address</span><strong>${walletAddress(record.to)}</strong></div>`:''}
  </div>
  ${record.batch?`<dl class="gift-breakdown batch-review">
    <div><dt>Estimated batch total · ${record.batch.count} ${record.batch.count===1?'box':'boxes'}</dt>
      <dd><strong>${e(record.batch.estimate)} ${e(record.denomination)}</strong></dd></div>
    ${record.batch.maximum?`<div><dt>Checkout limit</dt><dd>${e(record.batch.maximum)} ${e(record.denomination)}</dd></div>`:''}
  </dl>`:''}
  <p class="small muted">Valid until ${e(new Date(record.expires).toLocaleTimeString())}.</p>
  ${button('Approve in wallet','approve-trade',{id:record.id})}
  <p class="form-status" role="status"></p>`;
}
export function transactionStatus(record, purchase) {
  const label = record.status==='complete'?'Transaction confirmed':
    record.status==='failed'?'Transaction failed':record.status==='ready'?'Awaiting your approval':'Awaiting confirmation';
  const sale=record.status==='complete' && record.side==='sell';
  const bought=record.status==='complete' && record.side==='buy' && record.purpose==='trade';
  const detail = record.status==='complete' && record.received ?
    (sale?'Sold ':'')+e(record.received)+' '+e(record.receivedAsset || record.listing.symbol) : '';
  return `<h2 id="dialog-title">${label}</h2>
    ${detail ? '<p class="receipt-amount">'+detail+'</p>' : ''}
    ${bought?'<p class="credit-amount">Approved total <strong>'+e(record.debit)+' '+e(record.denomination)+'</strong></p>':''}
    ${sale?record.proceeds?'<p class="credit-amount">Net credited <strong>'+e(record.proceeds.amount)+' '+e(record.proceeds.symbol)+'</strong></p>':
      '<p class="small muted">Proceeds awaiting chain verification.</p>':''}
    ${record.problem || record.status==='failed'?note(record.problem || 'The provider reported a failed execution.','hint'):''}
    <div class="action-row">${explorer(record.explorer)}
    ${['pending','submitting','unknown'].includes(record.status)?button('Check status','check-trade',{id:record.id}):''}
    ${sale && !record.proceeds?button('Check proceeds','check-trade',{id:record.id,className:'secondary'}):''}
    ${purchase?.boxes?.length ? activityLink(purchase.boxes[0]) : ''}
    ${['gift-buy','basket-fee'].includes(record.purpose)?'<a class="secondary" href="#gift-checkout/'+e(record.group)+'">'+
      (record.purpose==='gift-buy' && record.checkoutKind!=='basket'?'Continue gift':'Continue checkout')+'</a>':''}
    ${record.purpose==='trade'?button('View activity','view-wallet-activity',{className:'secondary'}):
      '<a class="secondary" href="#wallet">View wallet</a>'}</div>`;
}

function balanceRows(rows) {
  if (!rows.length) return note('No holdings on this network.');
  return `<ul class="list">${rows.map(row=>`<li class="line"><span class="identity">${stock(row.symbol)}
    <span><strong>${e(row.symbol)}</strong>${row.balance!==row.available?'<span class="meta">'+e(row.available)+' available</span>':''}</span></span>
    <strong class="number">${e(row.balance)}</strong></li>`).join('')}</ul>`;
}
function activityRows(history) {
  if (!history.length) return note('No transactions yet.');
  return `<ul class="list">${history.map(row=>`<li class="line"><span><strong>${e({
      buy:'Buy',sell:'Sell',transfer:row.purpose==='checkout'?'Box purchase':'Send'
    }[row.side])} ${e(row.listing.symbol)}</strong><span class="meta">${e(chainOf(row.chain))} · ${e(date(row.time))}</span></span>
    <span class="actions"><span class="pill ${row.status==='complete'?'good':''}">${e(statusName(row.status))}</span>
    ${row.proceeds?'<span class="small">+'+e(row.proceeds.amount)+' '+e(row.proceeds.symbol)+'</span>':''}
    ${explorer(row.explorer)}
    ${row.status==='complete' && row.side==='sell' && !row.proceeds?
      button('Check proceeds','check-trade',{id:row.id,className:'secondary'}):''}
    ${['submitting','pending','unknown','complete'].includes(row.status) && row.purpose==='checkout' ?
      button('Check order','check-trade',{id:row.id,className:'secondary'}):
      ['submitting','pending','unknown'].includes(row.status)?button('Check status','check-trade',{id:row.id,className:'secondary'}):''}</span></li>`).join('')}</ul>`;
}
function myBoxes(boxes) {
  if (!boxes.length) return note('Your purchased and claimed boxes will appear here.');
  return `<ul class="list">${boxes.map(box=>`<li class="line"><span><strong>${e(box.title)}</strong><span class="meta">${e(chainOf(box.chain))} · ${e(statusName(box.state))}</span></span>${activityLink(box.id)}</li>`).join('')}</ul>`;
}
function giftStatuses(offer) {
  const totals=offer.tracking?.totals;
  if (!totals) return [];
  const unclaimed=offer.status==='scheduled'?'Scheduled':offer.status==='closed'?'Unclaimed':'Awaiting claim';
  return [['unclaimed',unclaimed,offer.left],['sealed','Sealed',totals.sealed],
    ['opening','Delivery pending',totals.opening],['opened','Delivered',totals.opened],
    ['released','Released',totals.released]].filter(([, ,count])=>count>0);
}
function sentGifts(offers) {
  const gifts=offers.filter(offer=>offer.mine && offer.kind==='gift');
  if (!gifts.length) return note('You have not sent any gifts yet.')+gate('Create a gift','gifts/new');
  return `<ul class="list sent-gifts">${gifts.map(offer=>`<li class="line sent-gift-row">
    <div><strong>${e(offer.title)}</strong><span class="meta">${e(chainOf(offer.chain))} ·
      ${offer.tracking?.addressed?'Addressed gift':'Claim link'}</span></div>
    <div class="actions sent-gift-states">${giftStatuses(offer).map(([key,label,count])=>
      `<span class="pill${key==='opened'?' good':''}">${e(offer.count===1?label:count+' '+label.toLowerCase())}</span>`).join('')}</div>
    <a class="quiet-button" href="#offer/${e(offer.id)}">Track gift</a>
  </li>`).join('')}</ul>`;
}
export function walletView(state,history=state.wallet?.history ?? []) {
  const info = state.wallet;
  const personal = state.personal;
  const cfg = NETWORKS[state.chain];
  const deposit = fundingAddress(info,state.chain);
  const tabs = { holdings:'Holdings', boxes:'Boxes', gifts:'Gift links', activity:'Activity' };
  const active = tabs[state.walletTab] ? state.walletTab : 'holdings';
  const funds = info?.balances.filter(row=>row.chain===state.chain && Number(row.balance)>0) || [];
  const switchWallet = '<div class="action-row">'+button('Disconnect','disconnect',{className:'quiet-button'})+'</div>';
  const walletFunds = state.chain==='solana'?'<p class="small muted">This wallet signs in to Fleck. Use a Solana wallet or exchange to fund Solana orders.</p>':personal ? balanceRows([
    {symbol:'ETH',balance:personal.eth ?? 'Unavailable',available:personal.eth ?? 'Unavailable'},
    {symbol:cfg.stable,balance:personal.stable ?? 'Unavailable',available:personal.stable ?? 'Unavailable'}
  ]) : `<p class="muted small">Switch your wallet to ${e(cfg.name)} to read balances.</p>${button('Switch network','switch-network',{className:'secondary'})}`;
  const tabContent = {
    holdings: `<div class="duo wallet-overview">
      ${panel('True Markets balance',deposit ? balanceRows(funds)+
        '<div class="action-row">'+gate('Add funds','fund')+gate('Withdraw','send','secondary')+'</div>'+
        '<details><summary>Deposit address</summary>'+walletAddress(deposit)+'</details>' :
        note(state.walletError || (state.available?'Add funds to buy stock on '+cfg.name+'.':'Gateway setup required for trading.'),'hint')+
        (state.available?gate('Add funds','fund'):''))}
      <section class="wallet-account"><h2>Connected wallet</h2>
        ${walletAddress(state.address)}
        <details><summary>Wallet balances</summary>${walletFunds}</details>${switchWallet}</section></div>`,
    boxes: panel('Your boxes',myBoxes(state.boxes)),
    gifts: panel('Sent gifts',sentGifts(state.offers)),
    activity:panel('Activity',activityRows(history))
  };
  return head('Wallet','',`<div class="actions">${networkSelect(state.chain)}${button('Refresh','reload',{className:'secondary'})}</div>`)+
    `<div class="tabs wallet-tabs">${Object.entries(tabs).map(([id,label])=>button(label,'wallet-tab',{id,className:id===active?'chip active':'chip'})).join('')}</div>`+
    tabContent[active];
}
export function fundView(state, choices, fundingAsset) {
  const cfg = NETWORKS[state.chain];
  const locked = !state.available;
  const addr = fundingAddress(state.wallet,state.chain);
  const fundButtons = !addr ? `${locked?note('Gateway setup required to deposit.','hint'):button('Get deposit address','wallet-initialize')}` :
    `${walletAddress(addr)}${button('Copy address','copy',{id:addr,className:'quiet-button'})}
    ${state.chain==='solana'?'<p>Send Solana USDC to this address from your Solana wallet or exchange. Refresh the balance after it confirms.</p>':
    actionForm('fund',`
      <label>Token<select name="asset" id="deposit-asset">${choices.map(item=>option(item.address,item.symbol+' · '+item.name,fundingAsset)).join('')}</select></label>
      ${field('Amount to move','amount','required inputmode="decimal" placeholder="0.00"')}
      <p class="small muted">Your wallet will display the network fee before you approve.</p>
      ${submit('Continue in wallet')}<div class="form-status" role="status"></div>`)}
      ${state.fundReceipt?'<p class="hint">Deposit submitted. '+explorer(state.fundReceipt)+'</p>':''}`;
  return head('Add funds','Deposit to your True Markets balance before buying stock.',networkSelect(state.chain))+
    `<div class="duo">${panel('Deposit on '+cfg.name,fundButtons)}
    ${panel('Settlement',`
      <p>Use ${e(cfg.stable)} on ${e(cfg.name)} for stock purchases. True Markets gives your Fleck account a separate deposit address.</p>
      <div class="action-row">${button('Refresh balance','reload',{className:'secondary'})}
      ${state.returnTo?gate('Continue '+state.returnLabel,state.returnTo,'secondary'):gate('View wallet','wallet','secondary')}</div>
    `)}</div>`;
}
export function sendView(state, choices) {
  return head('Withdraw','Send holdings from your True Markets balance.',networkSelect(state.chain))+
    `<section class="panel compact">${choices.length ? actionForm('send',`
      <label>Token<select name="asset" required>${choices.map(row=>option(row.id,row.symbol+' · '+row.available+' available')).join('')}</select></label>
      ${field('Recipient wallet','to','required value="'+e(state.chain==='solana'?'':state.address)+'" spellcheck="false"')}
      ${field('Amount','amount','required inputmode="decimal" placeholder="0.00"')}
      <p class="small muted">The recipient receives tokens on ${e(chainOf(state.chain))}.</p>
      ${submit('Review send')}<div class="form-status" role="status"></div>`) :
      note(state.walletError || 'There are no funds to send on this network.')+gate('Fund','fund')}</section>`;
}

const offerTitle = { gift:'Gifts', mystery:'Mystery boxes', basket:'Baskets', campaign:'Campaigns' };
const offerIntro = {
  gift:'Send a sealed gift by address or claim link.', mystery:'Open a surprise from a stocked pool of tokenized assets.',
  basket:'Buy a sealed mix of tokenized stocks.', campaign:'Create and claim community stock rewards.'
};
export const kindRoute = { gift:'gifts', mystery:'boxes', basket:'baskets', campaign:'campaigns' };
const createLabel = { gift:'Create a gift', mystery:'Stock boxes', basket:'Create a basket', campaign:'Launch a campaign' };
export function offersView(kind,rows,marketTab) {
  const filtered = kind==='mystery'?rows.filter(item=>marketTab==='all'||item.tier===marketTab):rows;
  const open = item => ['available','scheduled'].includes(item.status);
  const available = filtered.filter(item=>kind==='campaign' ? (marketTab==='open'?open(item):!open(item)) :
    item.mine || open(item));
  const tabs = kind==='mystery' ? ['box-tier',[['all','All'],['standard','Standard'],['premium','Premium']]] :
    kind==='campaign' ? ['campaign-tab',[['open','Open'],['finished','Finished']]] : null;
  return head(offerTitle[kind],offerIntro[kind],gate(createLabel[kind],kindRoute[kind]+'/new'))+
    (tabs?`<div class="tabs wallet-tabs">${tabs[1].map(([id,label])=>
      button(label,tabs[0],{id,className:marketTab===id?'chip active':'chip'})).join('')}</div>`:'')+
    (available.length ? `<div class="gallery">${available.map(offer=>`
      <article class="tile">${artwork(offer.theme,false,labels[offer.kind])}<div class="tile-body">
      <div class="action-row">${networkPill(offer.chain)}${offer.kind==='mystery'?'<span class="pill">'+e(offer.tier)+'</span>':''}</div>
      <h2>${e(offer.title)}</h2><p>${offer.price?e(offer.price)+' '+e(NETWORKS[offer.chain].stable)+' per box':e(statusName(offer.status))}</p>
      ${gate(offer.mine?'Manage':offer.kind==='gift'?'View gift':'View '+(offer.kind==='mystery'?'box':offer.kind),'offer/'+offer.id,'secondary')}</div></article>`).join('')}</div>` :
      note(kind==='gift'?'Your gift links will appear here.':kind==='campaign'?(marketTab==='open'?'No open campaigns.':'No finished campaigns.'):
        kind==='mystery'?'No mystery boxes are stocked yet.':'No baskets are stocked yet.'));
}
const selectStock = (choices, name) => `<label>Asset<select name="${name}" aria-label="Asset" required>
  <option value="">Select an asset</option>${choices.map(row=>option(row.id,row.symbol+' · '+row.available+' available')).join('')}</select></label>`;
export function mixFields(kind, choices, removable = true) {
  return `<div class="composition-row">${selectStock(choices,'asset')}
    ${field(kind==='campaign'?'Reward units per box':'Units per box','units','required inputmode="decimal" placeholder="0.00"')}
    ${kind==='mystery'?field('Number of boxes','stock','required min="1" max="200" type="number" value="1"'):''}
    ${kind==='basket'?field('Weight (%)','weight','required min="1" max="100" type="number"'):''}
    ${removable?button('Remove','remove-asset',{className:'quiet-button small'}):''}
    ${kind==='campaign'?'<details class="campaign-reserve"><summary>Set a delivery fee limit</summary>'+
      field('Fee units per box','feeReserve','inputmode="decimal" placeholder="From available holdings"')+'</details>':''}</div>`;
}
export function composer(kind, state, choices) {
  const tag = createLabel[kind];
  if (!choices.length) return head(tag,'',networkSelect(state.chain))+
    `<div class="duo composer-layout">
      ${panel('Contents',note(state.walletError || 'Add stock to your trading wallet to fill this box.','hint')+
        '<div class="action-row">'+gate('Buy stocks','trade')+gate('Fund','fund','secondary')+'</div>')}
      <aside class="preview">${artwork('cobalt',false,labels[kind])}</aside>
    </div>`;
  const sale = kind==='mystery'||kind==='basket';
  const addressed = kind==='gift' && state.giftDelivery==='wallet';
  return head(tag,'',networkSelect(state.chain))+
    `<div class="duo composer-layout">
    ${panel('Contents',actionForm('create-offer',`
      <input type="hidden" name="kind" value="${kind}">
      <div id="components">${mixFields(kind,choices,false)}${kind==='basket'?mixFields(kind,choices,false):''}</div>
      ${button('Add asset','add-asset',{className:'secondary small'})}
      <div class="fields rule">
        ${addressed?'<input type="hidden" name="count" value="1">':kind!=='mystery'?
          field('Number of boxes','count','required min="1" max="1000" type="number" value="1"'):''}
        ${sale?field('Price per box ('+NETWORKS[state.chain].stable+')','price','required inputmode="decimal" placeholder="0.00"'):''}
        ${kind==='mystery'?'<label>Edition<select name="tier"><option value="standard">Standard</option><option value="premium">Premium</option></select></label>':''}
      </div>
      ${kind==='gift'?field(addressed?'Recipient wallet':'Restrict to recipient wallets (optional)','targets',
        (addressed?'required ':'')+'placeholder="0x…" spellcheck="false"')+
        `<p class="small muted">${addressed?'Separate multiple addresses with commas. Each wallet gets one box.':'Leave blank to let the link holder claim.'}</p>`:''}
      ${kind==='campaign'?'<div class="fields"><label>Distribution<select name="method"><option value="first">First come, first served</option><option value="raffle">Random draw</option></select></label><label>Entry requirement<select name="task"><option value="none">Any connected wallet</option><option value="verified">Verified Fleck wallet</option><option value="buy">Confirmed stock buy</option><option value="open">Opened box</option></select></label></div>'+
        field('Allowed wallets (optional)','targets','placeholder="Wallet addresses separated by commas" spellcheck="false"'):''}
      <div class="fields rule">
        ${field('Title','title','id="offer-title" maxlength="50" required')}
        <label>Wrap<select name="theme" id="offer-theme">${boxWraps.map(theme=>
          option(theme,theme[0].toUpperCase()+theme.slice(1),'cobalt')).join('')}</select></label>
      </div>
      <label>Note <span class="muted">(optional)</span><textarea id="offer-note" name="note" maxlength="160"></textarea></label>
      <details class="claim-dates"><summary>${kind==='campaign'?'Schedule (optional)':'Claim window'}</summary><div class="fields">
        ${field('Starts (optional)','start','type="datetime-local"')}${field('Ends (optional)','end','type="datetime-local"')}
      </div></details>
      ${submit(kind==='campaign'?'Review campaign':'Review and sign')}<div class="form-status" role="status"></div>
    `))}
    <aside class="preview" id="offer-preview" aria-label="Gift preview">${composerPreview('cobalt','', '')}</aside></div>`;
}
export function composerPreview(theme,title,details) {
  return artwork(theme,false,title||'Stock gift')+`<div class="preview-caption"><h2>${e(title || 'Box preview')}</h2>
    ${details?'<p class="muted">'+e(details)+'</p>':''}</div>`;
}
function recipientPage({title='A gift for you',note:message,chain,theme,kind='gift',state},content) {
  return `<article class="gift-recipient box-delivery" aria-labelledby="gift-title">
    ${artwork(theme,state==='opened',labels[kind])}
    <div class="gift-letter">
      ${chain?networkPill(chain):''}
      <h1 id="gift-title">${e(title)}</h1>
      ${message?'<p class="gift-message">'+e(message)+'</p>':''}
      <div class="gift-letter-body">${content}</div>
    </div>
  </article>`;
}
function recipientAddress(label,address) {
  return `<dl class="recipient-address"><dt>${e(label)}</dt><dd>${walletAddress(address)}</dd></dl>`;
}
export function recipientLink(target,problem='') {
  return recipientPage({title:problem?'Link unavailable':undefined},
    note(problem || 'Connect the recipient wallet to see this box.','recipient-guidance')+
    (problem?button('Use another wallet','disconnect',{id:target}):gate('Connect wallet',target)));
}
function receivedGift(offer,address) {
  const target='offer/'+offer.id;
  let content;
  if (offer.private) {
    content=note('Connect the recipient wallet to see this gift.','recipient-guidance')+gate('Connect wallet',target);
  } else if (offer.forwarded) {
    content=note('You sent this box to another wallet.','recipient-guidance')+
      button('View your boxes','view-boxes',{className:'secondary'});
  } else if (offer.box) {
    content=note('This gift was claimed by your wallet.','recipient-guidance')+gate('View your box','box/'+offer.box);
  } else if (offer.status==='available') {
    const identity=address?recipientAddress('Claim for',address):note('Connect a wallet to claim this gift.','recipient-guidance');
    const verification=offer.requireVerified?note('Claims require a verified Fleck wallet.','small muted'):'';
    const action=!address?gate('Connect wallet',target):
      offer.verificationNeeded?button('Verify wallet','verify-offer',{id:offer.id}):
      button('Claim gift','claim-offer',{id:offer.id});
    content=identity+verification+action+'<p class="form-status" role="status"></p>';
  } else {
    const availability=offer.status==='scheduled'?'Opens '+date(offer.start):
      offer.status==='filled'?'All boxes have been claimed.':'Gift claims have closed.';
    content=note(availability,'recipient-guidance');
  }
  return recipientPage(offer,content);
}
function trackedBoxes(boxes) {
  const states={sealed:'Sealed',opening:'Delivery pending',opened:'Delivered'};
  return `<ul class="list tracked-boxes">${boxes.map((box,index)=>`<li class="tracked-box">
    <div class="line"><span><strong>${e(box.recipient?shortAddress(box.recipient):'Box '+(index+1))}</strong>
      <span class="meta">${e(box.forwarded?'Forwarded':box.delivered?'Delivered '+date(box.delivered):'Sealed '+date(box.time))}</span></span>
      <span class="pill${box.state==='opened'?' good':''}">${e(states[box.state])}</span></div>
    ${box.items?.length?`<details${boxes.length===1?' open':''}><summary>${box.state==='opened'?'Delivery receipt':'Transfer details'}</summary>
      ${giftDeliveries(box.items)}</details>`:''}
  </li>`).join('')}</ul>`;
}
function sentGift(offer) {
  const {totals,addressed,boxes,purchases}=offer.tracking;
  const opened=totals.opened===offer.count;
  const dates=offer.status==='scheduled'?'Claims open '+date(offer.start):
    offer.status==='available' && offer.end!=null?'Claims close '+date(offer.end):'';
  return head(offer.title,offer.note,button('All sent gifts','view-gift-links',{className:'quiet-button'}))+
    `<div class="duo sent-gift-layout box-delivery"><div class="sent-gift-details">
      ${panel('Delivery status',`
        <div class="actions">${networkPill(offer.chain)}<span class="small muted">${addressed?'Addressed gift':'Claim link'}</span></div>
        <dl class="gift-status-grid">${giftStatuses(offer).map(([key,label,count])=>
          `<div${key==='opened'?' class="gift-status-delivered"':''}><dt>${e(label)}</dt><dd>${e(count)}</dd></div>`).join('')}</dl>
        ${dates?note(dates,'small muted'):''}
        <div class="offer-controls">
          ${button('Copy link','copy-link',{id:'offer/'+offer.id})}
          ${button('Refresh status','refresh-gift',{className:'secondary'})}
          ${offer.left>0?button('Release unused assets','release-offer',{id:offer.id,className:'quiet-button'}):''}
        </div>
        ${purchases.length?`<details class="gift-purchase-receipts"><summary>Purchase receipts</summary>${giftDeliveries(purchases,'Stock purchases')}</details>`:''}
      `)}
      ${boxes.length?panel('Boxes',trackedBoxes(boxes)+
        (totals.opening?note('The recipient can select Check delivery from their box.','small muted'):'')):''}
    </div>${artwork(offer.theme,opened,'Gift')}</div>`;
}
export function offerView(offer, state) {
  if (offer.kind==='gift') return offer.mine?sentGift(offer):receivedGift(offer,state.address);
  const sale = ['mystery','basket'].includes(offer.kind);
  const profile = offer.mine ? '<p class="hint">Your funded offer</p>' : '';
  const dates = offer.status==='scheduled'?'<p class="small muted">Starts '+e(date(offer.start))+'</p>':
    offer.end!=null?'<p class="small muted">Ends '+e(date(offer.end))+'</p>':'';
  const controls = [];
  if (offer.mine) {
    controls.push(button('Copy link','copy-link',{id:'offer/'+offer.id,className:'secondary'}));
    if(offer.left>0) controls.push(button('Release unused assets','release-offer',{id:offer.id,className:'quiet-button'}));
  } else if (offer.box) {
    controls.push(activityLink(offer.box));
  } else if (sale && offer.status==='available') {
    const max = Math.min(20,offer.left);
    const quantity = state.homeOffer===offer.id ? Math.min(max,state.homeCount) : 1;
    controls.push(actionForm('checkout',field('Boxes','count','type="number" required min="1" max="'+max+'" value="'+quantity+'"')+
      submit('Review purchase')+'<div class="form-status" role="status"></div>',{id:offer.id}));
  } else if (offer.status==='available') {
    controls.push(button('Claim box','claim-offer',{id:offer.id}));
  }
  if (state.address && !offer.mine && !offer.box && !offer.allowed) {
    controls.splice(0,controls.length,note('This link is for selected wallets.','hint'));
  } else if (offer.verificationNeeded && !offer.box && controls.length) {
    controls.splice(0,controls.length,button('Verify wallet','verify-offer',{id:offer.id}));
  }
  if (!state.address && controls.length>0) {
    controls.splice(0,controls.length,gate('Connect wallet','offer/'+offer.id));
  }
  return head(offer.title,offer.note)+`<div class="duo">
    ${panel(sale?'Get a box':labels[offer.kind],`
      <div class="actions">${networkPill(offer.chain)}<span class="pill ${offer.status==='available'?'good':''}">${e(offer.direct?'Assigned':statusName(offer.status))}</span></div>
      ${offer.price?`<p class="receipt-amount">${e(offer.price)} ${e(NETWORKS[offer.chain].stable)} <small>per box</small></p>`:''}
      <p>${offer.direct?e(offer.count)+' assigned '+(offer.count===1?'box':'boxes'):e(offer.left)+' of '+e(offer.count)+' boxes available'}</p>${dates}
      ${offer.requireVerified || offer.task==='verified'?'<p class="small muted">A verified Fleck wallet is required.</p>':''}
      ${profile}
      <div class="offer-controls">${controls.join('')}</div>
    `)}
    <section>${artwork(offer.theme,false,labels[offer.kind])}${sale?composition(offer):''}</section>
    </div>`;
}
function composition(offer) {
  const mystery = offer.kind==='mystery';
  const total = offer.items.reduce((sum,item)=>sum+(item.remaining||0),0);
  const percentages = offer.items.map(item=>mystery?(total?item.remaining*100/total:0):item.weight);
  const rows = offer.items.map((item,index)=>`<li class="line"><span class="identity">${stock(item.listing.symbol)}
    <span><strong>${e(item.listing.symbol)}</strong><span class="meta">${e(item.qty)} units</span></span></span>
    <strong>${percentages[index].toLocaleString(undefined,{maximumFractionDigits:1})}%</strong></li>`).join('');
  const chart = `<div class="mix-chart" aria-hidden="true">${percentages.map((value,index)=>
    `<i style="--w:${value}%;--color:${swatches[index%swatches.length]}"></i>`).join('')}</div>`;
  return '<div class="band">'+panel(mystery?'Current pool odds':'Target weights',chart+'<ul class="list">'+rows+'</ul>')+'</div>';
}
function giftDeliveries(items,label='Stock delivery') {
  return `<ul class="gift-deliveries list" aria-label="${e(label)}">${items.map(item=>{
    const {symbol,name}=item.listing;
    const detail=item.problem?'Pending':item.status==='sealed'?'Waiting to deliver':statusName(item.status);
    return `<li class="gift-delivery-line">
      <div class="gift-delivery-row">
        <div class="gift-delivery-token"><strong>${e(symbol)}</strong><span class="small muted">${e(name)}</span></div>
        <div class="gift-delivery-result">
          ${item.received?'<strong>'+e(item.received)+' '+e(symbol)+'</strong>':'<span class="small muted">'+e(detail)+'</span>'}
          ${explorer(item.explorer)}
        </div>
      </div>
      ${item.qty && item.received && item.qty!==item.received?note('Box amount before delivery deductions '+item.qty+' '+symbol+'.','small muted'):''}
      ${item.problem?note(item.problem,'gift-delivery-problem'):''}
      ${item.requestId?`<details class="small"><summary>Request details</summary><p class="proof">True Markets request ${e(item.requestId)}</p></details>`:''}
    </li>`;
  }).join('')}</ul>`;
}
export function boxView(box) {
  const opened=box.state==='opened';
  const sealed=box.state==='sealed';
  const solana=box.chain==='solana';
  const receiving=box.receiving || (solana?null:box.owner);
  const heading=opened?(solana?'Delivered to your Solana address':'Delivered to your wallet'):
    sealed?'Your sealed box':'Delivery pending';
  let action;
  if (opened) action=button('View your boxes','view-boxes',{className:'secondary'});
  else if (solana && !receiving) {
    action=actionForm('open-solana-box',field('Solana receiving address','recipient','required spellcheck="false"')+
      submit('Open box'),{id:box.id});
  } else action=button(sealed?'Open box':'Check delivery','open-box',{id:box.id});
  return recipientPage(box,`
    <h2 id="gift-delivery-heading" tabindex="-1">${e(heading)}</h2>
    ${receiving?recipientAddress(opened?'Received by':'Receiving address',receiving):''}
    ${box.items?.length?giftDeliveries(box.items):''}
    <div class="gift-delivery-controls">${action}<p class="form-status" role="status"></p></div>
    ${sealed?'<details class="gift-letter-details"><summary>Send it sealed</summary>'+actionForm('send-box',
        field('Recipient wallet','to','required placeholder="0x…" spellcheck="false"')+submit('Approve send','secondary')+
        '<div class="form-status" role="status"></div>',{id:box.id})+'</details>':''}
    ${box.commitment?'<details class="gift-letter-details"><summary>Draw record</summary><p class="proof">'+e(box.commitment)+'</p>'+
      (box.proof?'<pre class="proof">'+e(JSON.stringify(box.proof,null,2))+'</pre>':'')+'</details>':''}`);
}
export function bridgeView() {
  return head('Bridge','Move assets between chains')+
    panel('Relay', '<p class="muted">Choose the source chain, destination and amount in Relay.</p><a target="_blank" rel="noopener noreferrer" class="button" href="https://relay.link/bridge/robinhood">Continue to Relay ↗</a>', 'compact');
}
