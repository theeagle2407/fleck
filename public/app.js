import { api, escapeText, humanError } from './client.js';
import { BrowserWallet, walletOptions } from './wallet.js';
import { EVM_ADDRESS, fundingAddress, NETWORKS, ZERO } from './networks.js';
import { maxBoxes, homeModes, homeStocks, homeView, listedOffers } from './home.js';
import {
  afterDeliveryReserve, giftCheckoutView, giftRecipientPreview, giftRecipients, giftStocks, giftSubtotal, giftView,
  sealReview, updateGiftPreview
} from './gifts.js';
import { publicPages, publicView, stocksRows, stocksView, stockPrice } from './pages.js';
import { receiptView } from './receipt.js';
import { basketChoices, basketComposer, basketCosts, basketPreview, basketsView, basketView, basketWeight, findBasketAsset } from './baskets.js';
import { BASKET_ASSET_LIMIT } from './basket-rules.js';
import { campaignReview, campaignView } from './campaigns.js';
import { updateArtwork } from './box-art.js';
import { animateTotal, boxEntrance, connectMotion, dialogEntrance, openBoxArt } from './motion.js';
import {
  boxView, composer, composerPreview, connectPage, footer, fundView, gate,
  head, header, kindRoute, marketRows, mixFields, note, offerView, offersView, recipientLink,
  bridgeView, sendView, swapBalance, tradeReview, tradeView, transactionStatus, walletView
} from './views.js';

const app = document.querySelector('#app');
const pageHeader = document.querySelector('#header');
const dialog = document.querySelector('#dialog');
const dialogBody = document.querySelector('#dialog-body');
const toast = document.querySelector('#toast');
const presentMotion = connectMotion(app);
const state = {
  address:null, available:false, reviewOnly:false, offers:[], boxes:[], stats:{}, assets:[], catalogTime:0, wallet:null,
  walletTab:'holdings', side:'buy', chain:'base', marketTab:'all', campaignTab:'open', selected:{}, review:null, returnTo:null,
  homeMode:'gift', giftDelivery:'link', prefillGiftDelivery:false, homeOffer:null, homeCount:1, marketTake:60, giftPlans:[],
  basketSort:'latest', basketPrice:'', basketRecipes:[], currentBasket:null, basketBudgets:{},
  stockSearch:'',stockPage:0,stockPrices:new Map(),swapSearch:'',community:null,verifyReturn:null,
  deliveryReserves:{},entryReview:null,sealApproval:null,campaignApproval:null
};
const kindFor = Object.fromEntries(Object.entries(kindRoute).map(([kind,path])=>[path,kind]));
const gated = new Set(['wallet','fund','send','box','gift-checkout']);
const communityPages=new Set(['leaderboard','rewards','verify','about']);
const giftDesigns={};
const basketDesigns={};
const swapDrafts=new Map();
const stockRequests=new Map();
let giftPicker=null;
let choices = [];
let step = 0;
let connectBusy = false;
let noticeTimer;
let approvalPoll;
let walletRead=0;
let stockSearchTimer;
let stockScan=0;
let intent = null;
const route = () => (location.hash === '#receipt' ? 'home' : location.hash.slice(1).trim()) || 'home';
const selectedNetwork = () => Object.keys(NETWORKS).find(key=>NETWORKS[key].id===wallet.chain);
const hasAddress = () => Boolean(state.address && wallet.owner===state.address);

const wallet = new BrowserWallet(async change => {
  if (change==='accounts') {
    try { await wallet.logout(); } catch {}
    Object.assign(state,{address:null,wallet:null,personal:null,review:null,fundReceipt:null});
    dialog.close();
    notify('Wallet changed. Connect your selected account.');
  } else if (selectedNetwork()) state.chain = selectedNetwork();
  await render();
});
function notify(message, error=false) {
  clearTimeout(noticeTimer);
  toast.classList.toggle('error',error);
  toast.textContent = message;
  noticeTimer = setTimeout(()=>{ toast.textContent=''; },6500);
}
function waitPanel(text) {
  return note(text,'loading');
}
function showDialog(contents,confirmed=false) {
  const currentTitle=dialogBody.querySelector('h2')?.textContent;
  const isNew=!dialog.open;
  dialogBody.innerHTML = contents;
  if (isNew) dialog.showModal();
  if (isNew || currentTitle!==dialogBody.querySelector('h2')?.textContent) dialogEntrance(dialogBody,confirmed);
}
function renderHeader(current) {
  pageHeader.innerHTML = header(current,hasAddress()?state.address:null,wallet.option?.name,state.reviewOnly);
}
function advance(target) {
  if (route()===target) void render();
  else location.hash = target;
}
function rememberReturn(current,target) {
  if (!['fund','trade','swap'].includes(target) || current===target) return;
  const swapping=['trade','swap'].includes(current);
  if (swapping && target==='fund' && state.returnTo) return;
  if (/^(boxes|gifts|baskets|campaigns)\/new$/.test(current)) {
    state.returnTo=current;
    state.returnLabel=current==='gifts/new'?'your gift':current==='campaigns/new'?'your campaign':'your offer';
  } else if (target==='trade' && current.startsWith('offer/') && app.querySelector('.campaign-detail')) {
    state.returnTo=current;
    state.returnLabel='campaign';
  } else if (target==='fund' && (swapping || current.startsWith('offer/') || current.startsWith('gift-checkout/'))) {
    state.returnTo=current;
    state.returnLabel=swapping?'your trade':'checkout';
  }
}
async function signInto(option, target) {
  if (connectBusy) return;
  connectBusy=true;
  try {
    showDialog('<h2 id="dialog-title">Connect '+escapeText(option.name)+'</h2><p>Finish the connection and sign in using your wallet.</p>');
    const account = await wallet.connect(option, target.startsWith('box/')?null:state.chain);
    if (account!==state.address) {
      Object.assign(state,{wallet:null,personal:null,walletError:null,fundReceipt:null,review:null});
    }
    state.address=account;
    await sync();
    dialog.close();
    intent=null;
    advance(target);
  } catch(error) {
    walletPicker(target,humanError(error));
  } finally { connectBusy=false; }
}
function walletPicker(target, error='') {
  intent=target;
  showDialog(`<h2 id="dialog-title">Connect wallet</h2>
    ${error ? '<p class="form-status error">'+escapeText(error)+'</p>':''}
    ${choices.length ? '<div class="wallet-options">'+choices.map((item,index)=>
      '<button class="secondary" type="button" data-action="connect-provider" data-id="'+index+'">'+
      escapeText(item.name)+' <span aria-hidden="true">↗</span></button>').join('')+'</div>' :
      '<p>Open Fleck in a browser with a wallet such as MetaMask, Rabby or Coinbase Wallet installed.</p>'+
      '<a class="secondary" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">Get MetaMask ↗</a>'}`);
}
async function go(target,connect=false) {
  if (connectBusy) return;
  if (state.reviewOnly && (connect || gated.has(target.split('/')[0]) ||
    target==='campaigns/new' || target==='boxes/new' || target.startsWith('offer/'))) {
    return advance('receipt');
  }
  const previous = route();
  rememberReturn(previous,target);
  if (state.returnTo===target) state.returnTo=null;
  if (hasAddress() || (!connect && (target==='gifts/new' || target==='baskets/new' ||
    target==='baskets' || target.startsWith('basket/') || publicPages.has(target) || ['receipt','trade','swap','campaigns','boxes'].includes(target)))) {
    dialog.close();
    advance(target);
    return;
  }
  if (target.startsWith('offer/')) {
    try { state.chain=(await api('/offer/'+target.slice(6))).chain; } catch {}
  }
  choices=await walletOptions();
  intent=target;
  if (choices.length===1) return signInto(choices[0],target);
  walletPicker(target);
}
async function sync() {
  const snapshot = await api('/session');
  const active=wallet.owner===snapshot.address && snapshot.address;
  const session=snapshot.address;
  Object.assign(state,{...snapshot,address:active || null});
  if (session && !active) {
    await wallet.logout();
    const publicState=await api('/session');
    Object.assign(state,publicState);
  } else if (!active && wallet.owner) wallet.detach();
}
async function loadWallet(current) {
  const request=++walletRead;
  try {
    const info = await api('/wallet');
    if (wallet.owner===current && request===walletRead) {
      state.wallet=info;
      state.walletError=null;
    }
    return info;
  } catch(error) {
    if (wallet.owner===current && request===walletRead) {
      state.wallet=null;
      state.walletError=humanError(error);
    }
  }
}
async function loadCatalog() {
  if (state.catalogTime>Date.now()-45000) return;
  const result=await api('/catalog');
  const rank = ['NVDAC','NVDA','AAPLC','AAPL','SPYC','SPY','MSFTC','MSFT','TSLAC','TSLA'];
  const scores = new Map(rank.map((value,index)=>[value,index]));
  state.assets = result.assets.slice().sort((a,b)=>
    (scores.get(a.symbol.toUpperCase())??rank.length) - (scores.get(b.symbol.toUpperCase())??rank.length) ||
      a.symbol.localeCompare(b.symbol));
  state.catalogTime=Date.now();
}
async function fillStockPrices() {
  const scan=++stockScan;
  const pending=[...app.querySelectorAll('[data-stock-price]')];
  for (let offset=0;offset<pending.length;offset+=4) {
    if (route()!=='stocks' || scan!==stockScan) return;
    await Promise.all(pending.slice(offset,offset+4).map(async cell=>{
      const id=cell.dataset.stockPrice;
      if (!state.stockPrices.has(id)) {
        if (!stockRequests.has(id)) {
          stockRequests.set(id,api('/price/'+id).catch(()=>null).finally(()=>stockRequests.delete(id)));
        }
        state.stockPrices.set(id,await stockRequests.get(id));
      }
      if (cell.isConnected && scan===stockScan) cell.innerHTML=stockPrice(state.stockPrices.get(id));
    }));
  }
}
function paintStockRows() {
  const directory=app.querySelector('#stocks-directory');
  if (!directory) return;
  directory.innerHTML=stocksRows(state);
  void fillStockPrices();
}
function selectedListing(eligible=homeStocks(state)) {
  const best=eligible.find(row=>row.id===state.selected[state.chain]);
  return best || eligible[0];
}
function swapDraft(asset) {
  const key=[state.chain,state.side,asset].join(':');
  if (!swapDrafts.has(key)) swapDrafts.set(key,{amount:'',limit:''});
  return swapDrafts.get(key);
}
function paintSwapBalance() {
  const summary=app.querySelector('#swap-balance');
  if (!summary) return;
  const focused=summary.contains(document.activeElement);
  summary.innerHTML=swapBalance(state,selectedListing());
  if (focused) summary.querySelector('button')?.focus({preventScroll:true});
}
async function refreshSwapBalance() {
  if (!hasAddress() || !state.available) return;
  const owner=state.address;
  await loadWallet(owner);
  if (hasAddress() && state.address===owner) paintSwapBalance();
}
function showMarkets(selected) {
  const list = document.querySelector('#market-list');
  if (!list) return;
  const query = document.querySelector('#market-search')?.value || '';
  list.innerHTML = marketRows(state.assets,query,selected?.id,state.chain,state.marketTake);
}
async function reference(selected, turn) {
  if (!selected) return;
  const label = document.querySelector('#reference');
  if (!label) return;
  try {
    const data=await api('/price/'+selected.id);
    if (turn!==step || !label.isConnected) return;
    const value=new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:6}).format(Number(data.price));
    const asOf=new Date(data.time).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'});
    label.textContent=value+' reference · '+asOf;
  } catch {
    if (turn===step && label.isConnected) label.textContent='Reference price unavailable. Review for an executable quote.';
  }
}
function holdings() {
  return (state.wallet?.balances || []).filter(row=>row.chain===state.chain && Number(row.available)>0);
}
function holdable(choices=holdings()) {
  return choices.filter(row=>state.assets.some(asset=>asset.id===row.id && asset.chain===state.chain && asset.tradeable &&
    asset.assetClass==='stock'));
}
function deposits() {
  const cfg=NETWORKS[state.chain];
  const choices = new Map([[cfg.stableAddress,{address:cfg.stableAddress,symbol:cfg.stable,name:'Settlement token',decimals:cfg.decimals}]]);
  for (const asset of state.assets) {
    if (asset.chain===state.chain && asset.assetClass==='stock' && asset.tradeable && EVM_ADDRESS.test(asset.address || '') &&
        asset.address.toLowerCase()!==ZERO) choices.set(asset.address,asset);
  }
  return [...choices.values()];
}
async function render() {
  const current = route();
  const turn = ++step;
  const [page,id] = current.split('/');
  const kind = kindFor[page];
  renderHeader(current);
  app.setAttribute('aria-busy','true');
  try {
    if (page==='home' || kind && id!=='new' || ['stocks','vault','partner','offer','wallet'].includes(page)) {
      const address=state.address;
      await sync();
      if (turn!==step) return;
      if (address!==state.address) renderHeader(current);
    }
    if (!hasAddress() && (gated.has(page) || (id==='new' && !['gifts','baskets'].includes(page)))) {
      app.innerHTML=state.reviewOnly?receiptView(true):
        page==='box' && id?recipientLink(current):connectPage(current);
      return;
    }
    if (page==='receipt') {
      app.innerHTML=receiptView(state.reviewOnly);
      return;
    }
    if (page==='home') {
      app.innerHTML=homeView(state);
      if (state.homeMode==='trade' && state.catalogTime<=Date.now()-45000) {
        state.catalogFailed=false;
        try { await loadCatalog(); } catch { state.catalogFailed=true; }
        if (turn===step) app.innerHTML=homeView(state);
      }
      return;
    }
    if (page==='bridge') {
      app.innerHTML=bridgeView();
      return;
    }
    if (page==='stocks') {
      app.innerHTML=head('Stocks')+waitPanel('Reading the True Markets catalog…');
      await loadCatalog();
      if (turn===step) {
        state.stockPrices.clear();
        app.innerHTML=stocksView(state);
        void fillStockPrices();
      }
      return;
    }
    if (publicPages.has(page)) {
      if (communityPages.has(page)) state.community=await api('/community');
      if (turn===step) app.innerHTML=publicView(page,state);
      return;
    }
    if (current==='gifts/new') {
      if (!state.assets.length) app.innerHTML=head('Create a gift')+waitPanel('Reading the stock catalog…');
      const [catalogReady]=await Promise.all([
        loadCatalog().then(()=>true,()=>false),
        ...(hasAddress() && state.available?[loadWallet(state.address)]:[])
      ]);
      if (turn===step) {
        state.catalogFailed=!catalogReady;
        app.innerHTML=giftView(state,giftDesign());
      }
      return;
    }
    if (current==='baskets/new') {
      if (!state.assets.length) app.innerHTML=head('Create a basket')+waitPanel('Reading the catalog…');
      await loadCatalog();
      if (turn===step) app.innerHTML=basketComposer(state,basketDesign());
      return;
    }
    if (page==='baskets') {
      app.innerHTML=basketsView(state);
      return;
    }
    if (page==='basket' && id) {
      app.innerHTML=waitPanel('Reading basket…');
      const basket=await api('/basket/'+id);
      if (turn===step) {
        state.chain=basket.chain;
        state.currentBasket=basket;
        app.innerHTML=basketView(state,basket);
      }
      return;
    }
    if (page==='gift-checkout' && id) {
      app.innerHTML=head('Checkout')+waitPanel('Reading your checkout…');
      const [plan]=await Promise.all([api('/gift-checkout/'+id),loadWallet(state.address)]);
      if (turn===step) {
        state.chain=plan.chain;
        app.innerHTML=giftCheckoutView(state,plan);
        if (state.entryReview?.id===id) {
          const quote=state.entryReview.trade;
          state.entryReview=null;
          if (plan.editable && quote.expires>Date.now() && plan.items.some(item=>item.tx===quote.id && item.status==='ready')) {
            review(quote);
          }
        }
      }
      return;
    }
    if (page==='trade' || page==='swap') {
      if (state.catalogTime<=Date.now()-45000) app.innerHTML=head('Swap')+waitPanel('Reading the market…');
      await loadCatalog();
      if (turn!==step) return;
      const listings=homeStocks(state);
      const selected=selectedListing(listings);
      app.innerHTML=tradeView(state,selected,listings,swapDraft(selected?.id));
      showMarkets(selected);
      void reference(selected,turn);
      void refreshSwapBalance();
      return;
    }
    if (page==='offer' && id) {
      app.innerHTML=waitPanel('Opening offer…');
      const offer=await api('/offer/'+id);
      if (turn===step) {
        state.chain=offer.chain;
        app.innerHTML=offer.kind==='campaign'?campaignView(offer,state):offerView(offer,state);
      }
      return;
    }
    if (page==='box' && id) {
      app.innerHTML=waitPanel('Loading your box…');
      const box=await api('/box/'+id);
      if (turn===step) app.innerHTML=boxView(box);
      return;
    }
    if (page==='wallet' && state.walletTab==='gifts') {
      app.innerHTML=walletView(state);
      return;
    }
    if (page==='wallet' && state.walletTab==='activity') {
      const {history}=await api('/activity');
      if (turn===step) app.innerHTML=walletView(state,history);
      return;
    }
    if (kind && id!=='new') {
      app.innerHTML=offersView(kind,state.offers.filter(item=>item.kind===kind),
        kind==='campaign'?state.campaignTab:state.marketTab);
      return;
    }
    if (['wallet','fund','send'].includes(page) || kind && id==='new') {
      const account=state.address;
      if (!state.wallet) app.innerHTML=head(page==='wallet'?'Wallet':page==='fund'?'Fund your wallet':'Your assets')+waitPanel('Reading your wallet…');
      const tasks=[loadWallet(account)];
      if (page==='wallet') tasks.push(wallet.readBalances(state.chain).catch(()=>null).then(balances=>{
        if (turn===step) state.personal=balances;
      }));
      if (page==='fund' || kind) tasks.push(loadCatalog().catch(()=>{}));
      await Promise.all(tasks);
      if (turn!==step) return;
      if (page==='wallet') app.innerHTML=walletView(state);
      else if (page==='fund') app.innerHTML=fundView(state,deposits(),state.depositAsset);
      else if (page==='send') app.innerHTML=sendView(state,holdings());
      else app.innerHTML=composer(kind,state,holdable());
      return;
    }
    app.innerHTML=head('This page is unavailable')+gate('Back to Fleck','home','secondary');
  } catch(error) {
    if (turn!==step) return;
    app.innerHTML=id && ['box','offer'].includes(page) && hasAddress() && error.status===404?
      recipientLink(current,humanError(error)):
      head('Fleck')+note(humanError(error),'zero')+
        '<button type="button" class="secondary" data-action="reload">Try again</button>';
  } finally {
    if (turn===step) {
      app.setAttribute('aria-busy','false');
      const variants={home:state.homeMode,trade:state.side,swap:state.side,wallet:state.walletTab,
        boxes:state.marketTab,campaigns:state.campaignTab,baskets:state.basketSort+'-'+state.basketPrice};
      presentMotion(current,variants[page]);
    }
  }
}
async function reload() {
  await sync();
  await render();
}
function review(record) {
  state.review=record;
  showDialog(tradeReview(record));
}
async function updateTransaction(result) {
  state.review=null;
  showDialog(transactionStatus(result.trade,result.purchase),result.trade.status==='complete');
  if (['pending','unknown','submitting'].includes(result.trade.status)) {
    clearTimeout(approvalPoll);
    const id=result.trade.id;
    let attempts=0;
    const poll=async()=>{
      if (!dialog.open || !dialogBody.querySelector('[data-action="check-trade"][data-id="'+id+'"]')) return;
      try {
        const fresh=await api('/trades/refresh',{id});
        if (!dialog.open || !dialogBody.querySelector('[data-action="check-trade"][data-id="'+id+'"]')) return;
        showDialog(transactionStatus(fresh.trade,fresh.purchase),fresh.trade.status==='complete');
        if (['complete','failed'].includes(fresh.trade.status)) { await render(); return; }
      } catch {}
      if (++attempts<4) approvalPoll=setTimeout(poll,3000);
    };
    approvalPoll=setTimeout(poll,2500);
  } else await render();
}
function status(form,text,error=false) {
  const item=form.querySelector('.form-status');
  if (item) {
    item.textContent=text;
    item.classList.toggle('error',error);
  } else if (text) notify(text,error);
}
async function selectedAsset(id,source) {
  const item=state.assets.find(asset=>asset.id===id && asset.chain===state.chain && asset.assetClass==='stock' && asset.tradeable);
  const form=app.querySelector('[data-form="trade"]');
  if (!item || !form) return;
  const current=route();
  state.selected[state.chain]=id;
  if (item.status==='sell_only' && state.side==='buy') {
    state.side='sell';
    await render();
  } else {
    const draft=swapDraft(id);
    form.elements.asset.value=id;
    form.elements.amount.value=draft.amount;
    if (form.elements.limit) {
      form.elements.limit.value=draft.limit;
      form.querySelector('.swap-limit').open=Boolean(draft.limit);
    }
    status(form,'');
    form.querySelector('#reference').textContent='Loading reference price…';
    showMarkets(item);
    paintSwapBalance();
    void reference(item,++step);
  }
  if (source.dataset.action && route()===current && state.selected[state.chain]===id) {
    app.querySelector('[data-form="trade"] [name="amount"]')?.focus();
  }
}
async function swapSide(side) {
  if (state.side===side) return;
  const current=route();
  state.side=side;
  await render();
  if (route()===current && state.side===side) app.querySelector('[data-action="'+side+'-side"]')?.focus({preventScroll:true});
}
async function copy(text) {
  await navigator.clipboard.writeText(text);
  notify('Copied.');
}
async function homeChoice(action,id,update) {
  Object.assign(state,update);
  await render();
  if(route()==='home')app.querySelector('[data-action="'+action+'"][data-id="'+CSS.escape(String(id))+'"][aria-pressed="true"]')?.focus();
}
async function publishOffer(form,values) {
  const items=Array.from(form.querySelectorAll('.composition-row'),row=>({
    asset:row.querySelector('[name="asset"]').value, amount:row.querySelector('[name="units"]').value,
    count:row.querySelector('[name="stock"]')?.value, weight:row.querySelector('[name="weight"]')?.value,
    feeReserve:row.querySelector('[name="feeReserve"]')?.value.trim() || undefined
  }));
  const input={...values,chain:state.chain,items,
    note:values.note.replace(/[\r\n]+/g,' '),
    targets:(values.targets||'').split(/[\s,]+/).filter(Boolean)};
  delete input.feeReserve;
  for (const endpoint of ['start','end']) {
    if (input[endpoint]) input[endpoint]=new Date(input[endpoint]).toISOString();
  }
  const owner=state.address;
  status(form,'Checking your holdings…');
  const draft=await api('/offers/draft',input);
  if (!form.isConnected || !hasAddress() || state.address!==owner || state.chain!==input.chain) return;
  if (draft.campaign) {
    state.campaignApproval={draft,owner};
    status(form,'');
    showDialog(campaignReview(draft));
    return;
  }
  status(form,'Approve the reservation in your wallet.');
  const signature=await wallet.sign(draft.message,input.chain);
  const offer=await api('/offers/publish',{id:draft.id,signature});
  await sync();
  advance('offer/'+offer.id);
  notify('Your funded offer is ready.');
}

function giftDesign() {
  let draft=giftDesigns[state.chain];
  if (!draft) {
    try { draft=JSON.parse(sessionStorage.getItem('fleck.gift.'+state.chain)); } catch {}
    if (!draft?.lines?.length) draft={
      mode:'buy',delivery:state.giftDelivery,count:'1',target:'',title:'',theme:'cobalt',note:'',start:'',end:'',maximum:'',
      lines:[{asset:giftStocks(state,'buy')[0]?.id ?? '',amount:'1'}],requestId:null
    };
    giftDesigns[state.chain]=draft;
  }
  if (state.prefillGiftDelivery) {
    draft.delivery=state.giftDelivery;
    draft.requestId=null;
    state.prefillGiftDelivery=false;
    saveGift(draft);
  }
  return draft;
}
function saveGift(draft) {
  try { sessionStorage.setItem('fleck.gift.'+state.chain,JSON.stringify(draft)); } catch {}
}
function readGiftForm(form) {
  const draft=giftDesign();
  const data=Object.fromEntries(new FormData(form));
  const prior=JSON.stringify(draft);
  for (const key of ['title','theme','note','count','target','start','end','maximum']) {
    if (Object.hasOwn(data,key)) draft[key]=data[key];
  }
  if (draft.delivery==='link') draft.requireVerified=data.requireVerified==='on';
  draft.lines=Array.from(form.querySelectorAll('.gift-line'),line=>({
    asset:line.querySelector('[name=asset]').value,amount:line.querySelector('[name=amount]').value,
    ...(draft.mode==='held'?{feeReserve:line.querySelector('[name=feeReserve]').value || '0'}:{})
  }));
  if (JSON.stringify(draft)!==prior) draft.requestId=null;
  saveGift(draft);
  return draft;
}
function editGift(change) {
  const form=document.querySelector('[data-form="compose-gift"]');
  if (!form) return;
  const draft=readGiftForm(form);
  change(draft);
  draft.requestId=null;
  saveGift(draft);
  app.innerHTML=giftView(state,draft);
}
function basketDesign() {
  return basketDesigns[state.chain]??={title:'',price:'',note:'',payout:'',theme:'moss',
    items:[{asset:'',weight:'50'},{asset:'',weight:'50'}]};
}
function readBasketForm(form) {
  const draft=basketDesign();
  const data=new FormData(form);
  for (const key of ['title','price','note','payout','theme']) draft[key]=data.get(key)??'';
  draft.items=Array.from(form.querySelectorAll('.basket-row'),row=>({
    asset:row.querySelector('[name=asset]').value.trim(),weight:row.querySelector('[name=weight]').value
  }));
  return draft;
}
function editBasketMix(form,index=null) {
  const draft=readBasketForm(form);
  if (index===null) {
    if (draft.items.length>=BASKET_ASSET_LIMIT) return;
    index=draft.items.length;
    draft.items.push({asset:'',weight:''});
  } else {
    if (draft.items.length<=2) return;
    draft.items.splice(index,1);
    index=Math.min(index,draft.items.length-1);
  }
  app.innerHTML=basketComposer(state,draft);
  app.querySelectorAll('#basket-components [name="asset"]')[index]?.focus();
}
function paintBasketMix(draft) {
  const total=basketWeight(draft);
  const weight=app.querySelector('#basket-weight');
  weight.textContent=total+'% allocated';
  weight.classList.toggle('complete',total===100);
  app.querySelector('#basket-mix-preview').innerHTML=basketPreview(state,draft);
}
function paintBasketCosts(input) {
  const count=Number(input.value);
  const costs=basketCosts(state.currentBasket,count,state.address);
  app.querySelectorAll('[data-basket-order]').forEach((element,index)=>{ element.textContent=costs.orders[index]; });
  app.querySelector('#basket-subtotal').textContent=costs.subtotal;
  const creator=app.querySelector('#basket-creator');
  if (creator) creator.textContent=costs.creator;
  animateTotal(app.querySelector('#basket-total'),costs.total);
  input.form.querySelectorAll('[data-action="basket-count"]').forEach(chip=>{
    const pressed=Number(chip.dataset.id)===count;
    chip.classList.toggle('active',pressed);
    chip.setAttribute('aria-pressed',String(pressed));
  });
}
async function publishBasket(form) {
  const draft=readBasketForm(form);
  const choices=basketChoices(state);
  const items=draft.items.map(({asset,weight})=>{
    const listing=findBasketAsset(choices,asset);
    if (!listing) throw new Error('Choose a matching asset from the catalog suggestions.');
    return {asset:listing.id,weight};
  });
  if (new Set(items.map(item=>item.asset)).size!==items.length) throw new Error('Choose a different asset in each row.');
  if (basketWeight(draft)!==100) throw new Error('Basket weights must total 100%.');
  if (!hasAddress()) return go('baskets/new',true);
  const {chain,address:owner}=state;
  const current=()=>route()==='baskets/new' && form.isConnected && hasAddress() &&
    state.chain===chain && state.address===owner;
  status(form,'Preparing your basket…');
  const approval=await api('/baskets/draft',{...draft,chain,items,note:draft.note.replace(/[\r\n]+/g,' ')});
  if (!current()) return;
  status(form,'Approve publishing in your wallet.');
  const signature=await wallet.sign(approval.message,chain);
  if (!current()) return;
  const published=await api('/baskets/publish',{id:approval.id,signature});
  if (current()) {
    delete basketDesigns[chain];
    advance('basket/'+published.id);
  }
}
function giftPickerRows() {
  const list=dialogBody.querySelector('#gift-choice-list');
  if(!list || !giftPicker) return;
  const draft=giftDesign();
  list.innerHTML=marketRows(giftStocks(state,draft.mode),dialogBody.querySelector('#gift-stock-search').value,
    draft.lines[giftPicker.index]?.asset,state.chain,giftPicker.take,'choose-gift-stock');
}
function openGiftPicker(index) {
  giftPicker={index,take:60};
  showDialog('<h2 id="dialog-title">Choose stock</h2><label>Search stocks'+
    '<input id="gift-stock-search" type="search" placeholder="Symbol or company"></label>'+
    '<div id="gift-choice-list" class="market-list"></div>');
  giftPickerRows();
  dialogBody.querySelector('input').focus();
}
async function beginGift(form) {
  const draft=readGiftForm(form);
  if (draft.lines.some(row=>!row.asset)) throw new Error('Choose a stock in each row.');
  const targets=draft.delivery==='wallet'?giftRecipients(draft.target):[];
  if (draft.delivery==='wallet' && (!targets.length || targets.some(value=>!EVM_ADDRESS.test(value)))) {
    throw new Error('Enter valid recipient wallet addresses.');
  }
  if (!hasAddress()) return go('gifts/new',true);
  if (!state.available) throw new Error('Gateway setup is required before stock can be reserved or purchased.');
  const body={kind:'gift',chain:state.chain,count:targets.length||draft.count,
    title:draft.title.trim() || 'A gift for you',theme:draft.theme,note:draft.note.replace(/[\r\n]+/g,' '),
    targets,requireVerified:draft.delivery==='link' && draft.requireVerified,maximum:draft.maximum,items:draft.lines};
  if (draft.delivery==='link') {
    for (const endpoint of ['start','end']) if (draft[endpoint]) body[endpoint]=new Date(draft[endpoint]).toISOString();
  }
  status(form,'Preparing your gift…');
  if (draft.mode==='held') {
    const approval=await api('/offers/draft',body);
    status(form,'');
    reviewSeal(approval,null,false);
  } else {
    draft.requestId ??= crypto.randomUUID();
    saveGift(draft);
    const plan=await api('/gifts/checkout',{...body,requestId:draft.requestId});
    if (plan.editable) {
      status(form,'Checking the stock price and fee…');
      try {
        const {trade}=await api('/gifts/next',{id:plan.id});
        if (trade?.status==='ready') state.entryReview={id:plan.id,trade};
      } catch(error) {
        const cancelled=await api('/gifts/cancel',{id:plan.id,onlyUnsubmitted:true}).catch(()=>null);
        if (cancelled && route()==='gifts/new' && state.chain===plan.chain && draft.requestId===plan.id) {
          draft.requestId=null;
          saveGift(draft);
        }
        throw error;
      }
    }
    if (route()!=='gifts/new' || state.chain!==plan.chain) return;
    advance('gift-checkout/'+plan.id);
  }
}
function reviewSeal(approval,checkout,basket) {
  state.sealApproval={approval,checkout,chain:state.chain,owner:state.address};
  showDialog(sealReview(approval,basket));
}
async function deliver(id,recipient) {
  const owner=wallet.owner;
  const current=()=>route()==='box/'+id && hasAddress() && wallet.owner===owner;
  const controls=app.querySelector('.gift-delivery-controls');
  const stage=app.querySelector('.gift-art');
  status(controls,'Requesting delivery…');
  if (stage) stage.dataset.boxOpening='';
  try {
    await wallet.sameAccount();
    if (!current()) return;
    const box=await api('/boxes/open',{id,recipient});
    if (!current()) return;
    app.innerHTML=boxView(box);
    if (box.state==='opened' && !stage?.classList.contains('opened')) {
      openBoxArt(app.querySelector('.gift-art'),app.querySelector('.gift-deliveries'));
    }
    app.querySelector('#gift-delivery-heading')?.focus({preventScroll:true});
  } catch(error) {
    if (current() && controls.isConnected) status(controls,humanError(error),true);
  } finally {
    if (stage) delete stage.dataset.boxOpening;
  }
}

const clicks = {
  'verify-receipt':async()=>{
    const result=app.querySelector('#receipt-verification');
    result.hidden=false;
    result.classList.remove('error');
    result.textContent='Checking the transaction on Base…';
    try {
      const receipt=await api('/receipt');
      result.textContent='Confirmed at block '+receipt.block.toLocaleString()+'. Payment and token credit match.';
    } catch(error) {
      result.classList.add('error');
      result.textContent=humanError(error);
    }
  },
  'connect-page': id=>go(id,true),
  'verify-offer': id=>{
    state.verifyReturn='offer/'+id;
    advance('verify');
  },
  'daily-checkin': async()=>{
    await api('/rewards/check-in',{});
    await render();
  },
  'stock-page': id=>{
    state.stockPage=Math.max(0,state.stockPage+(id==='prev'?-1:1));
    paintStockRows();
  },
  'trade-stock': id=>{
    const chosen=state.assets.find(item=>item.id===id && item.chain===state.chain && item.tradeable);
    if (!chosen) return;
    state.selected[state.chain]=chosen.id;
    state.side=chosen.status==='sell_only'?'sell':'buy';
    advance('trade');
  },
  'home-mode': id => Object.hasOwn(homeModes,id) &&
    homeChoice('home-mode',id,{homeMode:id,homeOffer:null,homeCount:1}),
  'gift-delivery': id => ['link','wallet'].includes(id) &&
    homeChoice('gift-delivery',id,{giftDelivery:id,prefillGiftDelivery:true}),
  'retry-gift-catalog': async () => {
    await render();
    if (route()==='gifts/new') {
      app.querySelector('[data-action="retry-gift-catalog"], [data-action="pick-gift-stock"]')?.focus();
    }
  },
  'preview-gift': (_,node) => {
    const draft=readGiftForm(node.closest('form'));
    showDialog(giftRecipientPreview(state,draft));
    boxEntrance(dialogBody.querySelector('.gift-art'));
  },
  'unwrap-gift-preview': (_,node) => {
    const contents=dialogBody.querySelector('#gift-preview-contents');
    const stage=dialogBody.querySelector('.gift-art');
    stage.classList.add('opened');
    contents.hidden=false;
    node.hidden=true;
    openBoxArt(stage,contents);
    contents.querySelector('h4').focus();
  },
  'pick-gift-stock': id => openGiftPicker(Number(id)),
  'more-choose-gift-stock': () => { giftPicker.take+=60; giftPickerRows(); },
  'choose-gift-stock': id => {
    if(!giftPicker) return;
    const index=giftPicker.index;
    editGift(draft=>{draft.lines[index].asset=id;});
    dialog.close();
  },
  'gift-preset': (id,node) => {
    const value=node.closest('.gift-line').querySelector('[name=amount]');
    value.value=id;
    value.dispatchEvent(new Event('input',{bubbles:true}));
  },
  'add-gift-stock': () => editGift(draft=>{
    if (draft.lines.length<20) draft.lines.push({asset:'',amount:draft.mode==='buy'?'1':''});
  }),
  'remove-gift-stock': id => editGift(draft=>{
    if (draft.lines.length>1) draft.lines.splice(Number(id),1);
  }),
  'add-basket-asset': (_,node) => editBasketMix(node.closest('form')),
  'remove-basket-asset': (index,node) => editBasketMix(node.closest('form'),Number(index)),
  'basket-count': id => {
    const input=document.querySelector('#basket-count');
    input.value=id;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  },
  'view-boxes': () => { state.walletTab='boxes'; advance('wallet'); },
  'view-gift-links': () => { state.walletTab='gifts'; advance('wallet'); },
  'view-wallet-activity': () => { state.walletTab='activity'; dialog.close(); advance('wallet'); },
  'refresh-gift': async () => {
    const current=route();
    await render();
    const refresh=app.querySelector('[data-action="refresh-gift"]');
    if (route()===current && refresh) {
      refresh.focus({preventScroll:true});
      notify('Gift status refreshed.');
    }
  },
  'use-delivery-quote': (id,node) => {
    const form=node.closest('form');
    const input=form.elements.namedItem(id);
    if (!input?.hasAttribute('data-fee-reserve')) return;
    input.closest('details').open=true;
    input.value=node.dataset.amount;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
  },
  'more-select-asset': () => { state.marketTake+=60; showMarkets(selectedListing()); },
  'buy-gift-next': async id => {
    const label=document.querySelector('#gift-checkout-status');
    const owner=state.address;
    const current=()=>route()==='gift-checkout/'+id && label.isConnected && hasAddress() && state.address===owner;
    label.textContent='Checking Gateway…';
    label.classList.remove('error');
    try {
      const next=await api('/gifts/next',{id});
      if (!current()) return;
      if (next.trade) {
        if (next.trade.status==='ready') review(next.trade);
        else {
          const refreshed=await api('/trades/refresh',{id:next.trade.id});
          if (current()) await updateTransaction(refreshed);
        }
      } else {
        reviewSeal(next.draft,id,Boolean(state.giftPlans.find(plan=>plan.id===id)?.recipe));
      }
      label.textContent='';
    } catch(error) {
      label.textContent=humanError(error);
      label.classList.add('error');
    }
  },
  'approve-seal': async id => {
    const current=state.sealApproval;
    if (current?.approval.id!==id || current.owner!==state.address || current.approval.expires<=Date.now()) {
      throw new Error('This review expired. Review delivery again.');
    }
    const signature=await wallet.sign(current.approval.message,current.chain);
    const offer=await api('/offers/publish',{id,signature});
    if (current.checkout) delete state.deliveryReserves[current.checkout];
    if (!offer.boxes) {
      delete giftDesigns[current.chain];
      try { sessionStorage.removeItem('fleck.gift.'+current.chain); } catch {}
    }
    state.sealApproval=null;
    dialog.close();
    await sync();
    advance(offer.boxes?'gift-checkout/'+current.checkout:'offer/'+offer.id);
  },
  'cancel-gift': async id => {
    showDialog(`<h2 id="dialog-title">Cancel checkout?</h2><p>Any assets already bought stay in your balance.</p>
      <button type="button" class="button" data-action="confirm-cancel-gift" data-id="${escapeText(id)}">Cancel checkout</button>`);
  },
  'confirm-cancel-gift': async id => {
    const plan=await api('/gifts/cancel',{id});
    if (!plan.recipe) {
      giftDesign().requestId=null;
      saveGift(giftDesign());
    }
    dialog.close();
    await sync();
    advance(plan.recipe?'basket/'+plan.recipe:'gifts/new');
  },
  'home-side': id => ['buy','sell'].includes(id) && homeChoice('home-side',id,{side:id}),
  'home-count': id => {
    if (!['basket','mystery'].includes(state.homeMode)) return;
    const offers=listedOffers(state,state.homeMode);
    const offer=offers.find(item=>item.id===state.homeOffer) || offers[0];
    const count=Number(id);
    if (offer && Number.isSafeInteger(count) && count>=1 && count<=maxBoxes(offer)) {
      return homeChoice('home-count',id,{homeOffer:offer.id,homeCount:count});
    }
  },
  'connect-provider': id => choices[Number(id)] && signInto(choices[Number(id)],intent || 'wallet'),
  'buy-side': () => swapSide('buy'),
  'sell-side': () => swapSide('sell'),
  'refresh-swap-balance': refreshSwapBalance,
  'select-asset': selectedAsset,
  'reload': reload,
  'wallet-tab': id => { state.walletTab=id; return render(); },
  'box-tier': id => { state.marketTab=id; return render(); },
  'campaign-tab': id => { state.campaignTab=id; return render(); },
  'refresh-campaign': async () => {
    const current=route();
    await render();
    if (route()===current) app.querySelector('[data-action="refresh-campaign"]')?.focus({preventScroll:true});
  },
  'approve-campaign': async (id,element) => {
    const approval=state.campaignApproval;
    if (approval?.draft.id!==id || approval.owner!==state.address || approval.draft.expires<=Date.now()) {
      throw new Error('This review expired. Review the campaign again.');
    }
    const current=()=>route()==='campaigns/new' && dialog.open && element.isConnected &&
      state.campaignApproval===approval && hasAddress() && state.address===approval.owner;
    status(dialogBody,'Confirm the reservation in your wallet…');
    const signature=await wallet.sign(approval.draft.message,approval.draft.campaign.chain);
    if (!current()) return;
    const offer=await api('/offers/publish',{id,signature});
    if (!current()) return;
    state.campaignApproval=null;
    dialog.close();
    advance('offer/'+offer.id);
  },
  'switch-network': async () => {
    const {provider}=await wallet.sameAccount();
    wallet.chain=await wallet.setNetwork(provider,state.chain);
    await render();
  },
  'disconnect': async target => {
    await wallet.logout();
    Object.assign(state,{address:null,wallet:null,personal:null,review:null,fundReceipt:null,returnTo:null});
    await sync();
    advance(target || 'home');
    notify(target?'Select the recipient account in your wallet, then connect.':'Wallet disconnected.');
  },
  'wallet-initialize': async () => {
    state.wallet=await api('/wallet/initialize',{});
    await render();
  },
  'check-trade': async id => updateTransaction(await api('/trades/refresh',{id})),
  'approve-trade': async (id,element) => {
    const record=state.review;
    if (record?.id!==id || record.expires<=Date.now()) throw new Error('This review expired. Request a fresh quote.');
    const owner=state.address;
    const page=route();
    const current=()=>dialog.open && element.isConnected && state.review===record &&
      hasAddress() && state.address===owner && route()===page;
    status(dialogBody,'Confirm in your wallet…');
    const signature=await wallet.sign(record.message,record.chain);
    if (!current()) return;
    status(dialogBody,'Submitting your approved order…');
    const result=await api('/trades/execute',{id,signature});
    if (current()) await updateTransaction(result);
  },
  'copy': copy,
  'copy-link': id => copy(location.origin+'/#'+id),
  'claim-offer': async (id,element) => {
    if (!hasAddress()) return go('offer/'+id);
    const owner=wallet.owner;
    const current=()=>route()==='offer/'+id && hasAddress() && wallet.owner===owner;
    const panel=element.closest('.gift-recipient, .campaign-detail .panel');
    if (panel) status(panel,'Checking your wallet…');
    try {
      await wallet.sameAccount();
      if (!current()) return;
      const claim=await api('/offers/claim',{id});
      if (!current()) return;
      if (claim.box) advance('box/'+claim.box);
      else await render();
    } catch(error) {
      if (!panel) throw error;
      if (current() && panel.isConnected) status(panel,humanError(error),true);
    }
  },
  'draw-offer': async id => { await api('/offers/draw',{id}); await reload(); },
  'release-offer': (id,element) => {
    const closes=element.closest('.campaign-detail')?.dataset.openClaims==='true';
    showDialog(`<h2 id="dialog-title">Release unused assets?</h2>
      <p>Unallocated stock returns to your available trading balance.</p>
      ${closes?'<p>This also closes the campaign to new claims.</p>':''}
      <button type="button" class="button" data-action="confirm-release" data-id="${escapeText(id)}">Release assets</button>`);
  },
  'confirm-release': async id => { await api('/offers/release',{id}); dialog.close(); await reload(); },
  'open-box': id => deliver(id),
  'add-asset': () => {
    const list=document.querySelector('#components');
    const kind=document.querySelector('[data-form="create-offer"] [name="kind"]').value;
    if (list.children.length>=(kind==='mystery'?12:20)) return;
    list.insertAdjacentHTML('beforeend',mixFields(kind,holdable()));
  },
  'remove-asset': (_,node) => {
    const row=node.closest('.composition-row');
    const basket=document.querySelector('[data-form="create-offer"] [name="kind"]').value==='basket';
    if (row.parentElement.children.length>(basket?2:1)) row.remove();
  }
};
const forms = {
  'verify-profile': async (form,values)=>{
    status(form,'Preparing wallet verification…');
    const draft=await api('/profile/draft',{listed:values.listed==='on'});
    const signature=await wallet.sign(draft.message,state.chain);
    await api('/profile/verify',{id:draft.id,signature});
    const next=state.verifyReturn??'verify';
    state.verifyReturn=null;
    advance(next);
    notify('Wallet verified.');
  },
  'compose-gift': beginGift,
  'edit-checkout': async(form,{count,maximum,...amounts})=>{
    await api('/gifts/edit',{id:form.dataset.id,count,maximum,amounts});
    await render();
  },
  'seal-gift': async(form,values)=>{
    const id=form.dataset.id;
    const deliveryFees=Object.fromEntries(Object.entries(values).map(([id,value])=>[id,value.trim()||'0']));
    const cue=form.querySelector('[data-delivery-quote]');
    cue.hidden=true;
    status(form,'Checking delivery…');
    let next;
    try {
      next=await api('/gifts/next',{id,deliveryFees});
    } catch(error) {
      const quote=error.deliveryQuote;
      const input=quote && form.elements.namedItem(quote.asset);
      if (input?.hasAttribute('data-fee-reserve')) {
        if (!afterDeliveryReserve(input.dataset.filled,quote.amount,Number(input.dataset.precision))) {
          throw new Error('Delivery costs '+quote.amount+' '+input.dataset.symbol+
            ' per box, which would use all of the stock. Your purchase is confirmed.');
        }
        cue.querySelector('[data-delivery-message]').textContent='Current fee '+quote.amount+' '+input.dataset.symbol;
        const use=cue.querySelector('button');
        use.dataset.id=quote.asset;
        use.dataset.amount=quote.amount;
        status(form,'');
        cue.hidden=false;
        use.focus();
        return;
      }
      if (error.status===503) throw new Error('Delivery quote is temporarily unavailable. Your purchase is confirmed. Try again later.');
      throw error;
    }
    status(form,'');
    if (next.draft) reviewSeal(next.draft,id,form.querySelector('[data-seal-kind]').dataset.sealKind==='basket');
    else if (next.trade.status==='ready') review(next.trade);
    else await updateTransaction({trade:next.trade});
  },
  'create-basket': publishBasket,
  'buy-basket': async (form,values) => {
    const recipe=form.dataset.id;
    const owner=state.address;
    state.homeOffer=recipe;
    state.homeCount=Number(values.count);
    state.basketBudgets[recipe]=values.maximum;
    if (!hasAddress()) return go('basket/'+recipe,true);
    status(form,'Preparing basket checkout…');
    const plan=await api('/baskets/checkout',{recipe,count:values.count,maximum:values.maximum,requestId:crypto.randomUUID()});
    if (route()==='basket/'+recipe && form.isConnected && hasAddress() && state.address===owner) {
      advance('gift-checkout/'+plan.id);
    }
  },
  'open-solana-box': (form,values)=>deliver(form.dataset.id,values.recipient),
  trade: async (form,values) => {
    const page=route(), {address:owner,chain,side}=state;
    const {asset,amount,limit=''}=values;
    Object.assign(swapDraft(asset),{amount,limit});
    if (!hasAddress()) return go(page,true);
    const current=()=>form.isConnected && route()===page && hasAddress() && state.address===owner &&
      state.chain===chain && state.side===side && form.elements.asset.value===asset &&
      form.elements.amount.value===amount && (form.elements.limit?.value??'')===limit;
    if (!fundingAddress(state.wallet,chain)) {
      const info=await loadWallet(owner);
      if (!current()) return;
      if (!info) throw new Error(state.walletError || 'Trading balance temporarily unavailable.');
      if (!fundingAddress(info,chain)) return go('fund');
    }
    status(form,'Getting the current execution quote…');
    let record;
    try {
      record=await api('/trades/prepare',{asset,amount:amount.trim(),limit:limit.trim(),requestId:crypto.randomUUID(),chain,side});
    } catch(error) {
      if (current()) throw error;
      return;
    }
    if (!current()) return;
    status(form,'');
    review(record);
  },
  send: async (form,values) => {
    status(form,'Getting the current transfer quote…');
    const record=await api('/trades/prepare',{...values,requestId:crypto.randomUUID(),chain:state.chain,side:'transfer'});
    status(form,'');
    review(record);
  },
  fund: async (form,values) => {
    const token=deposits().find(item=>item.address===values.asset);
    const address=fundingAddress(state.wallet,state.chain);
    if (!token || !address) throw new Error('Get a deposit address first.');
    status(form,'Check the amount and approve the deposit in your wallet.');
    state.fundReceipt=await wallet.fund(state.chain,token,address,values.amount);
    await render();
    notify('Deposit submitted. Use Refresh balance after confirmation.');
  },
  checkout: async (form,values) => {
    if(!hasAddress()) return go('offer/'+form.dataset.id);
    status(form,'Reserving the boxes and preparing your payment…');
    const result=await api('/offers/checkout',{offer:form.dataset.id,count:values.count});
    status(form,'');
    review(result.review);
  },
  'create-offer': publishOffer,
  'send-box': async (form,values) => {
    status(form,'Preparing the sealed box transfer…');
    const box=await api('/box/'+form.dataset.id);
    const draft=await api('/boxes/prepare-send',{id:box.id,to:values.to});
    const signature=await wallet.sign(draft.message,box.chain);
    const sent=await api('/boxes/send',{id:draft.id,signature});
    await sync();
    advance('wallet');
    showDialog(`<h2 id="dialog-title">Box sent</h2><p>Share the link with the recipient to open it.</p>
      <span class="address">${escapeText(sent.recipient)}</span><div class="action-row">
      <button type="button" class="button" data-action="copy-link" data-id="box/${escapeText(sent.id)}">Copy box link</button></div>`);
  }
};

document.addEventListener('click', async event => {
  const menu=pageHeader.querySelector('.header-more[open]');
  if (menu && (!menu.contains(event.target) || event.target.closest('.more-links a'))) menu.open=false;
  const element=event.target.closest('[data-go],[data-action]');
  if (!element) {
    if (event.target.closest('a[href^="#"]') && dialog.open) dialog.close();
    return;
  }
  if (event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const task=element.dataset.go ? ()=>go(element.dataset.go) :
    Object.hasOwn(clicks,element.dataset.action) ? ()=>clicks[element.dataset.action](element.dataset.id,element) : null;
  if (!task || element.dataset.busy) return;
  element.dataset.busy='true';
  if (element.tagName==='BUTTON') element.disabled=true;
  try { await task(); }
  catch(error) {
    if (element.closest('#dialog-body')?.querySelector('.form-status')) status(dialogBody,humanError(error),true);
    else notify(humanError(error),true);
  }
  finally {
    if (element.isConnected) {
      if (element.tagName==='BUTTON') element.disabled=false;
      delete element.dataset.busy;
    }
  }
});
document.addEventListener('submit', async event => {
  const form=event.target;
  const name=form.dataset.form;
  if (!name || !Object.hasOwn(forms,name)) return;
  event.preventDefault();
  if (state.reviewOnly) return advance('receipt');
  if (form.dataset.busy) return;
  form.dataset.busy='true';
  const button=form.querySelector('[type=submit]');
  if (button) button.disabled=true;
  try { await forms[name](form,Object.fromEntries(new FormData(form))); }
  catch(error) { status(form,humanError(error),true); }
  finally {
    if (button) button.disabled=false;
    delete form.dataset.busy;
  }
});
document.addEventListener('input', event => {
  const input=event.target;
  if (input.id==='stock-directory-search') {
    state.stockSearch=input.value;
    state.stockPage=0;
    clearTimeout(stockSearchTimer);
    stockSearchTimer=setTimeout(paintStockRows,180);
  }
  if (input.id==='market-search') {
    state.swapSearch=input.value;
    state.marketTake=60;
    showMarkets(selectedListing());
  }
  const swapForm=input.closest('[data-form="trade"]');
  if (swapForm && ['amount','limit'].includes(input.name)) {
    swapDraft(swapForm.elements.asset.value)[input.name]=input.value;
    status(swapForm,'');
  }
  if (input.id==='basket-count') paintBasketCosts(input);
  const basketForm=input.closest('[data-form="create-basket"]');
  if (basketForm) {
    const draft=readBasketForm(basketForm);
    if (['asset','weight','price'].includes(input.name)) paintBasketMix(draft);
    if (['theme','title'].includes(input.name)) {
      const stage=app.querySelector('#basket-preview .gift-art');
      if (updateArtwork(stage,draft.theme,draft.title || 'Basket')) boxEntrance(stage,true);
    }
    if (basketForm.querySelector('.form-status.error')) status(basketForm,'');
  }
  if (input.id==='gift-stock-search' && giftPicker) { giftPicker.take=60; giftPickerRows(); }
  if (input.hasAttribute('data-fee-reserve')) {
    const form=input.closest('[data-form="seal-gift"]');
    state.deliveryReserves[form.dataset.id]??={};
    state.deliveryReserves[form.dataset.id][input.name]=input.value;
    const reserve=input.value.trim()||'0';
    const net=afterDeliveryReserve(input.dataset.filled,reserve,Number(input.dataset.precision));
    form.querySelector('[data-net-gift="'+input.name+'"]').textContent=
      net?net+' '+input.dataset.symbol:'Adjust fee limit';
    form.querySelector('[data-max-fee="'+input.name+'"]').textContent=net?reserve+' '+input.dataset.symbol:'—';
    form.querySelector('[data-delivery-quote]').hidden=true;
    if (form.querySelector('.form-status.error')) status(form,'');
  }
  const giftForm=input.closest('[data-form="compose-gift"]');
  if (giftForm) {
    const draft=readGiftForm(giftForm);
    if (['amount','maximum','feeReserve'].includes(input.name) && giftForm.querySelector('.form-status.error')) {
      status(giftForm,'');
    }
    animateTotal(document.querySelector('#gift-subtotal'),draft.mode==='buy'?
      giftSubtotal(state,draft) || '—':'Stock holdings');
    if (input.name==='amount') input.closest('.gift-line').querySelectorAll('[data-action="gift-preset"]').forEach(
      node=>node.setAttribute('aria-pressed',String(node.dataset.id===input.value)));
    if (['title','note','theme'].includes(input.name)) {
      boxEntrance(updateGiftPreview(document.querySelector('#gift-preview'),draft),true);
    }
  }
  if (input.closest('[data-form="create-offer"]') && ['offer-title','offer-note','offer-theme'].includes(input.id)) {
    document.querySelector('#offer-preview').innerHTML=composerPreview(
      document.querySelector('#offer-theme').value,document.querySelector('#offer-title').value,document.querySelector('#offer-note').value);
  }
});
document.addEventListener('change', event => {
  if (event.target.id==='trade-asset') void selectedAsset(event.target.value,event.target);
  if(event.target.closest('[data-form="compose-gift"]')) {
    if (event.target.name==='gift-delivery') editGift(draft=>{draft.delivery=event.target.value;});
    if (event.target.name==='gift-source') editGift(draft=>{
      draft.mode=event.target.value;
      draft.lines=[{asset:giftStocks(state,draft.mode)[0]?.id ?? '',amount:draft.mode==='buy'?'1':''}];
    });
  }
  if (event.target.id==='deposit-asset') state.depositAsset=event.target.value;
  if (event.target.id==='basket-sort' || event.target.id==='basket-price') {
    state[event.target.id==='basket-sort'?'basketSort':'basketPrice']=event.target.value;
    void render();
  }
  if (event.target.id==='home-asset' && homeStocks(state).some(item=>item.id===event.target.value)) {
    state.selected[state.chain]=event.target.value;
  }
  if (event.target.id==='home-offer' && listedOffers(state,state.homeMode).some(item=>item.id===event.target.value)) {
    state.homeOffer=event.target.value;
    state.homeCount=1;
    void render();
  }
  if (event.target.id==='network-select' && Object.hasOwn(NETWORKS,event.target.value)) {
    const basketForm=document.querySelector('[data-form="create-basket"]');
    if (basketForm) readBasketForm(basketForm);
    state.chain=event.target.value;
    state.marketTake=60;
    state.stockPage=0;
    state.fundReceipt=null;
    if (route()==='home') {
      state.homeOffer=null;
      state.homeCount=1;
    }
    void render();
  }
});
window.addEventListener('hashchange',()=>{
  clearTimeout(stockSearchTimer);
  stockScan++;
  window.scrollTo({top:0});
  void render();
});
document.addEventListener('keydown',event=>{
  const menu=pageHeader.querySelector('.header-more[open]');
  if (event.key==='Escape' && menu) {
    menu.open=false;
    menu.querySelector('summary').focus();
  }
});
dialog.addEventListener('close',()=>{
  clearTimeout(approvalPoll);
  giftPicker=null;
  if (!dialog.open && route()==='gifts/new' && dialogBody.querySelector('.gift-recipient-preview')) {
    app.querySelector('[data-action="preview-gift"]')?.focus({preventScroll:true});
  }
  if (!dialog.open) state.campaignApproval=null;
});
document.querySelector('#footer').innerHTML=footer();

try {
  const snapshot=await api('/session');
  if (snapshot.address && await wallet.restore(snapshot.address)) {
    Object.assign(state,snapshot);
    if (selectedNetwork()) state.chain=selectedNetwork();
  } else if (snapshot.address) Object.assign(state,await api('/session'));
  else Object.assign(state,snapshot);
  await render();
} catch(error) {
  renderHeader(route());
  app.innerHTML=head('Fleck')+note(humanError(error))+'<button class="secondary" type="button" data-action="reload">Try again</button>';
  app.setAttribute('aria-busy','false');
}
