import { escapeText as e } from './client.js';
import { artwork } from './box-art.js';
import { button, gate, head, networkPill, note, statusName } from './views.js';

const requirements={
  none:'Any connected wallet',
  verified:'Verified Fleck wallet',
  buy:'Confirmed stock buy on this network after launch',
  open:'Delivered box on this network after launch'
};
const distribution=method=>method==='raffle'?'Raffle':'First come, first served';
const when=value=>new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const boxCount=count=>count+' '+(count===1?'box':'boxes');
const metric=(label,value)=>`<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`;

function campaignTerms({method,task,start,end,restricted}) {
  return `<dl class="gift-breakdown campaign-terms">
    ${metric('Distribution',distribution(method))}
    ${metric('Entry requirement',requirements[task])}
    ${restricted?metric('Access',typeof restricted==='number'?
      restricted+' selected '+(restricted===1?'wallet':'wallets'):'Selected wallets'):''}
    ${metric('Opens',when(start))}
    ${metric(method==='raffle'?'Entries close':'Claims close',when(end))}
  </dl>`;
}

export function campaignReview(approval) {
  const campaign=approval.campaign;
  return `<h2 id="dialog-title">Review campaign</h2>
    <div class="actions">${networkPill(campaign.chain)}<strong>${e(campaign.title)}</strong></div>
    ${campaignTerms(campaign)}
    <h3 class="campaign-review-heading">Reserve rewards for ${boxCount(campaign.count)}</h3>
    <ul class="list campaign-rewards">${campaign.rewards.map(item=>`<li class="line">
      <div><strong>${e(item.symbol)}</strong><span class="meta">${e(item.qty)} per box</span>
        <span class="meta">${item.feeReserve==null?'Delivery fee from available holdings':
          'Delivery fee limit '+e(item.feeReserve)+' per box'}</span></div>
      <strong class="number">${e(item.reserved)} ${e(item.symbol)}</strong>
    </li>`).join('')}</ul>
    ${button('Approve in wallet','approve-campaign',{id:approval.id})}
    <p class="form-status" role="status"></p>`;
}

function progress(offer) {
  const {claimed,awaitingWinners,totals}=offer.campaign;
  return `<dl class="gift-status-grid campaign-progress">
    ${offer.method==='raffle'?metric('Entries',offer.entrants):metric('Unclaimed',offer.left)}
    ${offer.draw?metric('Awaiting winner claims',awaitingWinners):''}
    ${metric('Claimed',claimed)}
    ${totals.sealed?metric('Sealed',totals.sealed):''}
    ${totals.opening?metric('Delivery pending',totals.opening):''}
    ${metric('Delivered',totals.opened)}
    ${totals.released?metric('Released',totals.released):''}
  </dl>`;
}

function ownerControls(offer) {
  return progress(offer)+`<div class="offer-controls">
    ${button('Copy campaign link','copy-link',{id:'offer/'+offer.id})}
    ${button('Refresh status','refresh-campaign',{className:'secondary'})}
    ${offer.method==='raffle' && offer.status==='closed' && !offer.draw?
      button('Draw winners','draw-offer',{id:offer.id,className:'secondary'}):''}
    ${offer.campaign.releasable?button('Release unused rewards','release-offer',{id:offer.id,className:'quiet-button'}):''}
  </div>`;
}

function participantControls(offer,address) {
  const {id,status,method,draw,entered,allowed,box,forwarded,task,campaign}=offer;
  const target='offer/'+id;
  const raffle=method==='raffle';
  const connect=gate('Connect wallet',target);
  const explain=text=>note(text,'campaign-feedback');
  if (box) return gate('View your box','box/'+box);
  if (forwarded) return explain('You sent this reward to another wallet.');
  if (address && !allowed) return explain('This campaign is limited to selected wallets.')+
    button('Use another wallet','disconnect',{id:target,className:'secondary'});
  if (status==='scheduled') return explain('This campaign opens '+when(offer.start)+'.');
  if (raffle && status==='closed') {
    if (!address) return explain(draw?'Connect your wallet to check your result.':'Entries have closed.')+connect;
    if (!draw) return explain('Entries have closed. Reveal the draw to see the results.')+
      button('Reveal results','draw-offer',{id,className:'secondary'});
    if (draw.winners.includes(address)) return explain('You won a reward box.')+button('Claim reward','claim-offer',{id});
    return explain(entered?'No prize for this wallet.':'The draw is complete.');
  }
  if (status!=='available') return explain(status==='filled'?'All rewards have been claimed.':'Claims have closed.');
  if (!address) return connect;
  if (entered) return explain('Your entry is in. Entries close '+when(offer.end)+'.')+
    button('Refresh status','refresh-campaign',{className:'secondary'});
  if (!campaign.requirementMet) {
    if (task==='verified') return explain('Verify your wallet to enter.')+button('Verify wallet','verify-offer',{id});
    if (task==='buy') return explain(requirements.buy+'.')+gate('Buy stocks','trade');
    if (task==='open') return explain(requirements.open+'.')+button('View your boxes','view-boxes');
  }
  return button(raffle?'Enter raffle':'Claim reward','claim-offer',{id});
}

export function campaignView(offer,state) {
  const {count,chain,method,status,mine,campaign}=offer;
  const raffle=method==='raffle';
  const statusLabel=raffle && status==='closed'?(offer.draw?'Draw complete':'Entries closed'):statusName(status);
  const capacity=raffle?(offer.draw?boxCount(offer.draw.winners.length)+' awarded':boxCount(count)+' in the draw'):
    status==='available'?boxCount(offer.left)+' available':boxCount(count)+' offered';
  return head(offer.title,offer.note,gate(mine?'My campaigns':'Browse campaigns',mine?'partner':'campaigns','secondary'))+
    `<div class="duo campaign-detail" data-open-claims="${mine && method==='first' && (status==='available'||status==='scheduled')}">
      <div class="campaign-information">
        <section class="panel">
          <h2>${mine?'Campaign progress':'Community rewards'}</h2>
          <div class="actions">${networkPill(chain)}<span class="pill${status==='available'?' good':''}">${e(statusLabel)}</span></div>
          ${mine?ownerControls(offer):`
            <p class="campaign-capacity">${e(capacity)}${raffle?' · '+e(offer.entrants)+(offer.entrants===1?' entry':' entries'):''}</p>
            <div class="offer-controls">${participantControls(offer,state.address)}</div>`}
          <p class="form-status" role="status"></p>
          <details class="campaign-rules"><summary>Campaign rules</summary>${campaignTerms({...offer,restricted:campaign.restricted})}</details>
        </section>
        <section class="panel campaign-prizes"><h2>Each reward box</h2>
          <ul class="list">${campaign.rewards.map(({name,symbol,qty})=>`<li class="line"><div>
            <strong>${e(symbol)}</strong><span class="meta">${e(name)}</span></div>
            <strong class="number">${e(qty)} ${e(symbol)}</strong></li>`).join('')}</ul>
        </section>
      </div>
      <aside class="preview">${artwork(offer.theme,false,offer.title,count>1)}</aside>
    </div>`;
}
