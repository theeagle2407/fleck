import { escapeText as e, formatUnits, parseUnits } from './client.js';
import { NETWORKS } from './networks.js';
import { artwork } from './box-art.js';
import { BASKET_BOX_LIMIT } from './basket-rules.js';
import { gate, networkSelect, option } from './views.js';
import { purchaseRecord } from './purchase-record.js';

export const homeModes = {
  gift:{ name:'Gift', heading:'Send a stock gift', art:'Stock gift', theme:'cobalt' },
  mystery:{ name:'Mystery boxes', heading:'Open a mystery box', art:'Mystery box', theme:'coral', grouped:true },
  basket:{ name:'Baskets', heading:'Buy a basket', art:'Stock basket', theme:'moss', grouped:true },
  trade:{ name:'Swap', heading:'Trade stocks', art:'Stock tokens', theme:'lilac' },
  campaign:{ name:'Campaigns', heading:'Stock rewards for your community', art:'Community box', theme:'coral', grouped:true }
};

export function listedOffers(state, kind) {
  const offers=state.offers.filter(offer=>offer.kind===kind && offer.chain===state.chain &&
    offer.status==='available' && !offer.mine);
  return kind==='basket'?[
    ...(state.basketRecipes??[]).filter(row=>row.chain===state.chain).map(row=>({...row,recipe:true})),...offers
  ]:offers;
}
export const maxBoxes=offer=>offer.recipe?BASKET_BOX_LIMIT:Math.min(20,offer.left);
export function homeStocks(state) {
  return state.assets.filter(asset=>asset.chain===state.chain && asset.assetClass==='stock' &&
    asset.tradeable && (state.side==='sell' || asset.status==='active'));
}
function choices(action, values, active, label) {
  return `<div class="ticket-choices" role="group" aria-label="${e(label)}">${values.map(([value,title])=>
    `<button type="button" data-action="${action}" data-id="${e(value)}" aria-pressed="${value===active}">${e(title)}</button>`).join('')}</div>`;
}
const proceed = (label, target) => gate(label,target,'button ticket-cta');
const actions = (...links) => '<div class="ticket-actions">'+links.join('')+'</div>';
const ticketField = (id, label, control) => `<div class="ticket-field"><label for="${id}">${e(label)}</label>${control}</div>`;

function gift(state) {
  return `<p class="ticket-intro">Choose how your gift will arrive.</p>
    ${choices('gift-delivery',[['link','Share a link'],['wallet','To a wallet']],state.giftDelivery,'Gift delivery')}
    ${actions(proceed('Create a gift','gifts/new'))}`;
}
function store(state, kind) {
  const isBox = kind==='mystery';
  const list = listedOffers(state,kind);
  const path = isBox?'boxes':'baskets';
  const name = isBox?'Mystery boxes':'Baskets';
  const create = isBox?'Stock a box':'Create a basket';
  if (!list.length) {
    return `<p class="ticket-intro">No ${isBox?'mystery boxes are stocked':'baskets are published'} on ${NETWORKS[state.chain].name} yet.</p>
      ${actions(proceed(create,path+'/new'),gate('Browse '+name.toLowerCase(),path,'secondary'))}`;
  }
  const offer = list.find(row=>row.id===state.homeOffer) || list[0];
  const max = maxBoxes(offer);
  const count = state.homeOffer===offer.id && state.homeCount<=max ? state.homeCount : 1;
  const cfg = NETWORKS[state.chain];
  const totals = formatUnits(parseUnits(offer.price,cfg.decimals)*BigInt(count),cfg.decimals);
  const counts = [...new Set([1,5,10,max])].filter(number=>number<=max).sort((a,b)=>a-b);
  return `${ticketField('home-offer',isBox?'Box':'Basket',`<select id="home-offer">${list.map(row=>option(row.id,row.title,offer.id)).join('')}</select>`)}
    <div class="ticket-field"><span class="ticket-label">Quantity</span>
      ${choices('home-count',counts.map(value=>[value,String(value)]),count,'Quantity')}</div>
    <p class="ticket-total"><span>Subtotal</span><strong>${e(totals)} ${cfg.stable}</strong></p>
    ${actions(proceed(isBox?'Buy a box':'Buy a basket',(offer.recipe?'basket/':'offer/')+offer.id),gate('Browse '+name.toLowerCase(),path,'secondary'))}`;
}
function trade(state) {
  const stocks = homeStocks(state);
  const selected = stocks.find(row=>row.id===state.selected[state.chain]) || stocks[0];
  const field = selected ? ticketField('home-asset','Stock',`<select id="home-asset">${stocks.map(item=>
    option(item.id,item.symbol+' · '+item.name,selected.id)).join('')}</select>`) :
    `<p class="ticket-intro">${state.catalogFailed?'Market listings are unavailable.':
      state.catalogTime?'No stocks are listed on this network.':'Reading market listings…'}</p>`;
  return `${choices('home-side',[['buy','Buy'],['sell','Sell']],state.side,'Trade side')}
    ${field}
    ${actions(proceed(state.side==='buy'?'Buy stocks':'Sell stocks','trade'))}`;
}
function campaigns(state) {
  const offers = listedOffers(state,'campaign');
  return offers.length
    ? `${ticketField('home-offer','Campaign',`<select id="home-offer">${offers.map(row=>
      option(row.id,row.title,state.homeOffer || offers[0].id)).join('')}</select>`)}
      ${actions(proceed('View campaign','offer/'+(offers.find(row=>row.id===state.homeOffer)||offers[0]).id),
        gate('Launch a campaign','campaigns/new','secondary'))}`
    : `<p class="ticket-intro">Set aside stock tokens for a first-come giveaway or a raffle.</p>
      ${actions(proceed('Launch a campaign','campaigns/new'),gate('Browse campaigns','campaigns','secondary'))}`;
}

function purchaseLink() {
  const {stockAmount,token,paymentAmount,paymentToken,network}=purchaseRecord;
  return `<a class="home-purchase" href="#receipt">
    <span class="home-purchase-mark" aria-hidden="true">✓</span>
    <span class="home-purchase-label"><strong>Recorded purchase</strong>
      <span>True Markets Gateway · ${network}</span></span>
    <span class="home-purchase-amount">${paymentAmount} ${paymentToken} → ${stockAmount} ${token}</span>
    <span class="home-purchase-link">View purchase receipt <span aria-hidden="true">→</span></span>
  </a>`;
}

export function homeView(state) {
  const mode = homeModes[state.homeMode];
  const actions = {
    gift, mystery: value => store(value, 'mystery'),
    basket: value => store(value, 'basket'), trade, campaign: campaigns
  };
  return `<section class="fleck-home">
    <div class="fleck-order">
      <h1>Stock, wrapped.</h1>
      <p class="fleck-intro">Choose a stock, wrap it, and let them open it.</p>
      <div class="home-tabs fleck-tabs" role="group" aria-label="Choose an action">
        ${Object.entries(homeModes).map(([id,item]) => `<button type="button"
          data-action="home-mode" data-id="${id}" aria-controls="home-ticket"
          aria-pressed="${id===state.homeMode}">${item.name}</button>`).join('')}
      </div>
      <div id="home-ticket" class="home-ticket fleck-ticket">
        <div class="fleck-ticket-head"><h2>${mode.heading}</h2>${networkSelect(state.chain)}</div>
        ${actions[state.homeMode](state)}
      </div>
      <p class="fleck-settlement">${NETWORKS[state.chain].stable} settlement · True Markets</p>
    </div>
    ${artwork(mode.theme, false, mode.art, mode.grouped)}
  </section>
  ${purchaseLink()}`;
}
