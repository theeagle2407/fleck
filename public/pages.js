import { escapeText as e, formatUnits, parseUnits, shortAddress } from './client.js';
import { NETWORKS } from './networks.js';
import { actionForm, button, gate, head, networkSelect, statusName } from './views.js';

export const publicPages=new Set(['stocks','vault','leaderboard','learn','partner','verify','rewards','faq','help','about']);
export const stockPageSize=20;
const number=value=>Number(value).toLocaleString();
const priceFormat=new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:6});
const panel=(title,body)=>`<section class="panel"><h2>${e(title)}</h2>${body}</section>`;
const table=(label,columns,rows)=>`<div class="directory-scroll"><table class="directory" aria-label="${e(label)}"><thead><tr>${columns.map(
  column=>`<th scope="col">${e(column)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const cells=(...values)=>'<tr>'+values.map(value=>'<td>'+value+'</td>').join('')+'</tr>';
const tag=(text,style='')=>`<span class="pill ${style}">${e(text)}</span>`;
const pools=state=>state.offers.filter(offer=>offer.kind==='mystery' && offer.chain===state.chain && offer.status==='available');

export function stockPrice(row) {
  if (row===undefined) return '<span class="muted">Loading…</span>';
  if (!row) return '<span class="muted">Unavailable</span>';
  return `<strong>${e(priceFormat.format(Number(row.price)))}</strong><span class="meta">${e(new Date(row.time).toLocaleTimeString())}</span>`;
}

export function stocksRows(state) {
  const query=state.stockSearch.trim().toLowerCase();
  const rows=state.assets.filter(item=>item.assetClass==='stock' && item.chain===state.chain &&
    [item.symbol,item.name,item.issuer].some(value=>String(value??'').toLowerCase().includes(query)));
  if (!rows.length) return '<p class="zero">No matching stock listings on this network.</p>';
  const pages=Math.ceil(rows.length/stockPageSize);
  const offset=Math.min(state.stockPage,pages-1)*stockPageSize;
  const poolQuantity=new Map();
  for (const pool of pools(state)) {
    for (const line of pool.items) {
      if (!line.remaining) continue;
      const id=line.listing.id;
      const total=(poolQuantity.get(id)??0n)+parseUnits(line.qty,line.listing.decimals)*BigInt(line.remaining);
      poolQuantity.set(id,total);
    }
  }
  const page=rows.slice(offset,offset+stockPageSize).map(row=>{
    const total=poolQuantity.get(row.id);
    return cells(`<strong>${e(row.symbol)}</strong><span class="meta">${e(row.name)}</span>`,
      `<span data-stock-price="${e(row.id)}">${stockPrice(state.stockPrices.get(row.id))}</span>`,
      total?`${e(formatUnits(total,row.decimals))} ${e(row.symbol)}`:'—',
      row.tradeable?button(row.status==='sell_only'?'Sell only':'Trade','trade-stock',{id:row.id,className:'quiet-button'}):tag('Unavailable'));
  });
  return table('Stock listings',['Stock','Reference price','Units in pools','Market'],page)+
    `<div class="spread directory-pagination"><span class="small muted">${number(offset+1)}–${number(Math.min(rows.length,offset+stockPageSize))} of ${number(rows.length)}</span>
      <div class="actions">${button('Previous','stock-page',{id:'prev',className:'secondary',disabled:offset===0})}
      ${button('Next','stock-page',{id:'next',className:'secondary',disabled:offset+stockPageSize>=rows.length})}</div></div>`;
}

export function stocksView(state) {
  return head('Stocks','Explore tokenized stocks available through True Markets.',networkSelect(state.chain))+
    `<label class="directory-search">Search stocks<input id="stock-directory-search" value="${e(state.stockSearch)}" type="search" placeholder="Ticker or company"></label>
    <p class="small muted">Prices are references. Swap provides an order quote.</p><section id="stocks-directory">${stocksRows(state)}</section>`;
}

function vaultView(state) {
  const available=pools(state);
  const total=available.reduce((sum,pool)=>sum+pool.left,0);
  return head('Vault','See what each live mystery pool can pay.',networkSelect(state.chain))+
    `<div class="fact-strip"><div><span>Available boxes</span><strong>${number(total)}</strong></div><div><span>Live pools</span><strong>${number(available.length)}</strong></div></div>`+
    (available.length?available.map(pool=>{
      const count=pool.items.reduce((sum,line)=>sum+line.remaining,0);
      const links=`<a class="secondary" href="#offer/${e(pool.id)}">View pool</a>`;
      const rows=pool.items.filter(line=>line.remaining>0).map(({listing,qty,remaining})=>cells(
        `<strong>${e(listing.symbol)}</strong><span class="meta">${e(listing.name)}</span>`,
        e(formatUnits(parseUnits(qty,listing.decimals)*BigInt(remaining),listing.decimals)),number(remaining),
        (remaining/count*100).toLocaleString(undefined,{maximumFractionDigits:2})+'%'));
      return `<section class="directory-section"><div class="spread"><div><h2>${e(pool.title)}</h2>${tag(pool.tier)}</div>${links}</div>`+
        table('Pool inventory',['Asset','Reserved units','Available boxes','Draw chance'],rows)+'</section>';
    }).join(''):`<p class="zero">There are no live pools on ${e(NETWORKS[state.chain].name)}.</p>`)+
    '<div class="action-row">'+gate('Browse mystery boxes','boxes','secondary')+gate('Stock a pool','boxes/new','secondary')+'</div>';
}

function totalsView(totals) {
  return `<div class="fact-strip">${[['Boxes created',totals.boxes],['Boxes opened',totals.opened],['Wallets with deliveries',totals.collectors]].map(
    ([label,value])=>`<div><span>${label}</span><strong>${number(value)}</strong></div>`).join('')}</div>`;
}

function leaderboardView(state) {
  const {board,totals}=state.community;
  return head('Leaderboard','Ranked by confirmed box deliveries.',gate('Wallet visibility','verify','secondary'))+totalsView(totals)+
    (board.length?table('Leaderboard',['Rank','Wallet','Mystery','Other boxes','Total opened'],board.map((row,index)=>cells(
      String(index+1),e(row.wallet)+(row.you?' <span class="small muted">You</span>':''),number(row.mystery),number(row.others),number(row.opened)))):
      '<p class="zero">Collectors appear here after opting in and opening their first box.</p>');
}

function rewardsView(state) {
  const {profile,points}=state.community;
  const tasks=[['Check in',points.checkin,profile?.today.checkin,
    profile?.verifiedAt?button('Check in','daily-checkin',{className:'secondary'}):gate('Verify wallet','verify','secondary')],
    ['Complete a trade',points.trade,profile?.today.trade,gate('Open swap','trade','secondary')],
    ['Open a box',points.open,profile?.today.open,button('My boxes','view-boxes',{className:'secondary'})]];
  return head('Rewards','Each activity earns XP once per UTC day.')+
    (profile?`<div class="fact-strip"><div><span>Your XP</span><strong>${number(profile.xp)}</strong></div></div>`:
      '<div class="action-row">'+button('Connect wallet','connect-page',{id:'rewards'})+'</div>')+
    table('Daily tasks',['Activity','XP','Today'],tasks.map(([label,xp,done,control])=>cells(e(label),'+'+xp,done?tag('Done','good'):control)));
}

function verifyView(state) {
  const profile=state.community.profile;
  const verified=Boolean(profile?.verifiedAt);
  return head('Verify','Confirm control of your Fleck wallet with a signature.')+
    panel('Wallet verification',profile?`<div class="action-row"><span class="address">${e(shortAddress(state.address))}</span>
      ${tag(verified?'Verified':'Awaiting signature',verified?'good':'')}</div>`+
      actionForm('verify-profile',`<label class="toggle-row"><input type="checkbox" name="listed" ${profile.listed?'checked':''}>Show my shortened wallet and openings on the leaderboard</label>
        <button class="button" type="submit">${verified?'Save visibility':'Verify wallet'}</button><p class="form-status" role="status"></p>`):
      button('Connect wallet','connect-page',{id:'verify'}))+
    '<div class="action-row">'+gate('View rewards','rewards','secondary')+gate('Leaderboard','leaderboard','secondary')+'</div>';
}

function partnerView(state) {
  const campaigns=state.offers.filter(offer=>offer.kind==='campaign' && offer.mine);
  return head('Partner','Create and manage campaigns funded with your token holdings.',gate('Launch a campaign','campaigns/new'))+
    panel('Your campaigns',campaigns.length?'<ul class="list">'+campaigns.map(offer=>`<li class="line"><div><strong>${e(offer.title)}</strong><span class="meta">${e(statusName(offer.status))} · ${offer.method==='raffle'?offer.entrants+(offer.entrants===1?' entry · ':' entries · '):''}${offer.campaign.claimed} of ${offer.count} claimed</span></div>${gate('Manage','offer/'+offer.id,'secondary')}</li>`).join('')+'</ul>':
      '<p class="zero">Your published campaigns will appear here.</p>')+
    '<div class="action-row">'+gate('Browse campaigns','campaigns','secondary')+'</div>';
}

function learnView() {
  const guides=[
    ['Send a gift','Choose what each box holds. Enter recipient wallets or create a link. Buy the assets at checkout or reserve your existing holdings. The recipient opens the sealed box to receive the tokens.','Create a gift','gifts/new'],
    ['Create a basket','Set the price and split it across 2–20 assets. Publish the recipe with a signature. A buyer chooses the box count and reviews each asset order and any creator payment.','Browse baskets','baskets'],
    ['Review an order','Check the selected network, requested amount, quoted fee and maximum debit. Gateway gives each asset its own quote and can enforce a minimum. The optional checkout limit covers settlement-token debits for that gift or basket.','View stocks','stocks'],
    ['Launch a campaign','Reserve the tokens your campaign will give away. Choose first come, first served or a raffle, set the dates, and pick a task or restrict entry to selected wallets.','Open Partner','partner']
  ];
  return head('Learn')+'<div class="duo guide-grid">'+guides.map(([title,body,label,route])=>panel(title,
    '<p>'+e(body)+'</p>'+gate(label,route,'secondary'))).join('')+'</div>';
}

function faqView() {
  const entries=[
    ['What are gifts, baskets and mystery boxes?','A gift holds the assets its sender chooses. A basket is a reusable recipe with published weights. A mystery box draws from a listed pool. Wallet → Boxes shows the sealed and delivered boxes you own.'],
    ['Why are there two wallet balances?','Your connected wallet signs into Fleck and approves actions. True Markets provides a separate wallet address for trading and settlement. Fleck shows both where they apply.'],
    ['Which wallets work?','Use an Ethereum browser wallet such as MetaMask, Rabby or Coinbase Wallet to sign in. For Solana, enter a Solana receiving address when opening a box.'],
    ['Which payment token do I use?','Base and Solana use USDC. Robinhood Chain uses USDG. Check the chain and token on the deposit page before transferring.'],
    ['How do I use a small budget?','Review one stock order and its fee before approving. True Markets can reject amounts below the listing’s minimum. Set a checkout limit to cap the settlement debits for the orders and any creator payment. Your funding transaction and delivery have their own fee checks.'],
    ['When do gifts expire?','Gift links can have an optional claim schedule. Once a box has been assigned to a recipient, they can keep it sealed or open it later.'],
    ['How does a link work on another device?','The recipient needs access to the same Fleck server. For a local test, open the link in another browser profile on the same computer.'],
    ['What does Verify mean?','Your signature confirms you control the connected wallet and lets you choose whether your shortened address appears in the leaderboard.'],
    ['What does Rewards show?','XP is based on check-ins, confirmed swaps and delivered boxes. Each activity can earn points once per UTC day.']
  ];
  return head('FAQ')+'<section class="faq-list">'+entries.map(([question,answer])=>
    `<details><summary>${e(question)}</summary><p>${e(answer)}</p></details>`).join('')+'</section>';
}

function aboutView(state) {
  return head('About Fleck','Send, collect and trade tokenized stocks.')+totalsView(state.community.totals)+
    '<div class="duo guide-grid">'+panel('From a stock to a gift','<p>Wrap tokenized stocks in a gift, share a reusable basket, or fund a campaign. Opening a box delivers its assets to the receiving wallet and shows the transaction receipt.</p>'+gate('Learn how it works','learn','secondary'))+
    panel('Execution by True Markets','<p>Fleck uses the Gateway catalog, order quotes, settlement wallets and transfers. Your wallet approves each purchase and the reservation of assets for a gift.</p><a class="secondary" href="https://docs.truemarkets.co/gateway/" target="_blank" rel="noopener noreferrer">Gateway documentation ↗</a>')+'</div>';
}

export function publicView(page,state) {
  const pages={vault:vaultView,leaderboard:leaderboardView,rewards:rewardsView,verify:verifyView,
    partner:partnerView,learn:learnView,faq:faqView,help:faqView,about:aboutView};
  return pages[page](state);
}
