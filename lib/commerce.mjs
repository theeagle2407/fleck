import { randomUUID } from 'node:crypto';
import { AppError, address, amount, check, datetime, decimal, field, hash, network, token, whole } from './domain.mjs';
import { destination, gatewayNumber } from './gateway.mjs';
import { authorizationText, matchesSignature } from './wallets.mjs';
import { decreaseHold, giftHold, memberAddress, spendable } from './trading.mjs';
import { NETWORKS } from '../public/networks.js';

const DAY=86400000;
const TYPES=['gift','basket','mystery','campaign'];
const OPEN_TRANSACTIONS=['submitting','pending','unknown'];
const look = (state,id) => { const row=state.offers[id]; check(row,'This offer is unavailable.',404); return row; };
const isSale = offer => ['basket','mystery'].includes(offer.kind);
const availability = (offer,now) => offer.end!=null && now>=offer.end?'closed':
  now<offer.start?'scheduled':offer.left>0?'available':'filled';
const holdingsId = (offer,asset) => 'offer:'+offer.id+':'+asset;
const boxUnits = row => gatewayNumber(row.qty)+gatewayNumber(row.feeReserve??'0',true);
function boxRecord(state,offer,recipient,lines,now,proof=null) {
  const id=token(20);
  const box={id,owner:recipient,offer:offer.id,source:offer.owner,title:offer.title,note:offer.note,
    chain:offer.chain,kind:offer.kind,theme:offer.theme,state:'sealed',time:now,proof,
    items:lines.map(({listing,qty,feeReserve})=>({listing,qty,feeReserve,status:'sealed',tx:null}))};
  state.boxes[id]=box;
  return id;
}
function viewBox(row) {
  const {id,owner,title,note,chain,kind,theme,state,items,proof,time,receiving}=row;
  return {id,owner,title,note,chain,kind,theme,state,time,receiving,commitment:proof?.commitment,
    ...(state!=='sealed'?{items:items.map(({listing,qty,status,received,explorer,problem,requestId})=>({listing,qty,status,received,explorer,problem,requestId})),
      ...(state==='opened'?{proof}:{} )}:{})};
}
function claimBox(state,offer,owner,now) {
  check(offer.left>0,'All available boxes have been allocated.',409);
  offer.left--;
  const id=boxRecord(state,offer,owner,offer.items,now);
  offer.claims[owner]=id;
  return id;
}
function remainingWinnerClaims(offer) {
  return offer.draw?.winners.filter(entry=>!offer.claims[entry]).length??0;
}
function campaignRewards(items) {
  return items.map(({listing,qty})=>({symbol:listing.symbol,name:listing.name,qty}));
}
function publicOffer(row,now,visitor) {
  const {id,kind,owner,chain,title,note,start,end,price,tier,count,left,method,task,draw,commitment,
    weights,theme,requireVerified,direct}=row;
  return {
    id,kind,owner,chain,title,note,start,end,price,tier,count,left,method,task,theme,requireVerified,direct,
    status:availability(row,now), mine:owner===visitor, box:row.claims[visitor]||null,
    entered:Boolean(row.entries[visitor]), entrants:Object.keys(row.entries).length,
    draw:draw?{ winners:draw.winners,seed:draw.seed,entries:draw.entries }:null,commitment,
    allowed:row.targets.length===0||row.targets.includes(visitor),
    ...(kind==='campaign'?{campaign:{claimed:Object.keys(row.claims).length,
      restricted:row.targets.length>0,awaitingWinners:remainingWinnerClaims(row)}}:{}),
    ...(isSale(row)?{items:row.items.map((line,i)=>({ listing:line.listing,qty:line.qty,
      ...(kind==='mystery'?{remaining:line.left}:{weight:weights[i]}) }))}:{})
  };
}
function giftTracking(state,offer,detail=false) {
  const claims=Object.entries(offer.claims);
  const totals={sealed:0,opening:0,opened:0,released:Math.max(0,offer.count-offer.left-claims.length)};
  const tracking={addressed:offer.targets.length>0,totals};
  const boxes=[];
  for(const [recipient,id] of claims) {
    const box=state.boxes[id];
    if (!box || box.offer!==offer.id) continue;
    totals[box.state]++;
    if (detail) boxes.push({
      state:box.state,time:box.time,delivered:box.delivered,forwarded:box.owner!==recipient,
      recipient:offer.targets.includes(recipient)?recipient:undefined,
      ...(box.state==='sealed'?{}:{items:box.items.map(({listing,qty,status,received,explorer,problem,requestId})=>({
        listing:{symbol:listing.symbol,name:listing.name},qty,status,received,explorer,problem,requestId
      }))})
    });
  }
  if (detail) {
    const plan=Object.values(state.giftPlans??{}).find(row=>row.offer===offer.id && row.owner===offer.owner);
    tracking.boxes=boxes;
    tracking.purchases=plan?.items.flatMap(({listing,tx})=>{
      const order=state.transactions[tx];
      return order?.owner===offer.owner && order.purpose==='gift-buy' && order.group===plan.id &&
        order.status==='complete' && order.explorer?
        [{listing:{symbol:listing.symbol,name:listing.name},received:order.received,explorer:order.explorer,status:'complete'}]:[];
    })??[];
  }
  return tracking;
}
function expirePurchases(state,now) {
  for(const order of Object.values(state.purchases)) {
    if(order.status!=='reserved' && order.status!=='review')continue;
    const tx=state.transactions[order.tx];
    if(tx && (OPEN_TRANSACTIONS.includes(tx.status)||tx.status==='complete'))continue;
    if(order.expires>now && tx?.status!=='failed')continue;
    const offer=state.offers[order.offer];
    offer.left+=order.lines.length;
    if(offer.kind==='mystery')for(const line of order.lines)offer.items[line.pool].left++;
    order.status='expired';
  }
}
function checkView(state,owner,id) {
  const row=state.boxes[id];
  check(row?.owner===owner,'This box is unavailable for your wallet.',404);
  return row;
}
function randomIndex(seed,id,i,stock) {
  const sum=stock.reduce((n,row)=>n+row,0);
  let point=Number(BigInt('0x'+hash(seed+':'+id+':'+i).slice(0,16))%BigInt(sum));
  return stock.findIndex(item=>(point-=item)<0);
}

export function offerTerms(owner,body,items,now) {
  const {kind,chain}=body;
  const targets=['gift','campaign'].includes(kind) && Array.isArray(body.targets)?[...new Set(body.targets.map(address))]:[];
  check(targets.length<=100 && !targets.includes(owner),'Choose up to 100 other sign-in addresses.');
  const count=kind==='mystery'?items.reduce((n,line)=>n+line.left,0):
    kind==='gift' && targets.length?targets.length:whole(body.count,1,kind==='campaign'?1000:100000,'Box count');
  const start=datetime(body.start,now);
  const defaultEnd=kind==='campaign'||kind==='mystery'?Math.max(now,start)+(kind==='campaign'?DAY:7*DAY):null;
  const end=datetime(body.end,defaultEnd);
  check(start>=now-60000 && start<=now+365*DAY &&
    (end===null || (end>Math.max(start,now) && end<=now+365*DAY)),'Choose valid claim dates.');
  const price=['basket','mystery'].includes(kind)?decimal(amount(body.price,NETWORKS[chain].decimals,'price per box')):null;
  const title=field(body.title,'title',50);
  const note=field(body.note||'','note',160,true);
  const theme=['moss','coral','lilac','cobalt'].includes(body.theme)?body.theme:'moss';
  const tier=body.tier==='standard'?'standard':'premium';
  const method=kind==='campaign' && body.method==='raffle'?'raffle':'first';
  const task=['none','buy','open','verified'].includes(body.task)?body.task:'none';
  const requireVerified=kind==='gift' && !targets.length && body.requireVerified===true;
  const weights=kind==='basket' ? body.items.map(line=>whole(line.weight,1,100,'Basket weight')):[];
  check(kind!=='basket'||weights.reduce((sum,value)=>sum+value,0)===100,'Basket weights must total 100%.');
  return {kind,chain,title,note,theme,tier,method,task,weights,targets,count,price,start,end,requireVerified};
}
export function offerApproval(draft) {
  const {id,message,expires,items}=draft;
  return {id,message,expires,delivery:items.filter(item=>item.feeReserve!=null)
    .map(({listing,qty,feeReserve,quotedFee})=>({symbol:listing.symbol,qty,feeReserve,quotedFee})),
    ...(draft.kind==='campaign'?{campaign:{
      title:draft.title,chain:draft.chain,count:draft.count,method:draft.method,task:draft.task,
      start:draft.start,end:draft.end,restricted:draft.targets.length,
      rewards:campaignRewards(items).map((reward,index)=>({...reward,feeReserve:items[index].feeReserve,
        reserved:decimal(boxUnits(items[index])*BigInt(draft.count))}))
    }}:{})};
}

function canReserve(state,balances,owner,chain,lines,planId) {
  if (planId) {
    const plan=state.giftPlans?.[planId];
    if (plan?.owner!==owner || plan.status!=='open' ||
      (plan.fee && state.transactions[plan.fee.tx]?.status!=='complete')) return false;
  }
  return lines.every(line=>{
    const reserved=planId?giftHold(planId,line.asset):null;
    const units=BigInt(line.units);
    if (reserved && BigInt(state.holds[reserved]?.units??0)<units) return false;
    return spendable(state,balances,owner,chain,line.asset,reserved)>=units;
  });
}

export class Commerce {
  constructor(store,trading,now=Date.now) { this.store=store; this.trading=trading; this.now=now; }

  snapshot(owner) {
    return this.store.update(state => {
      expirePurchases(state,this.now());
      const offers=Object.values(state.offers).filter(row=>!row.boxes && (row.kind!=='gift'||row.owner===owner))
        .sort((a,b)=>b.time-a.time);
      return {
        offers:offers.map(row=>({
          ...publicOffer(row,this.now(),owner),
          ...(row.kind==='gift' && row.owner===owner?{tracking:giftTracking(state,row)}:{})
        })),
        boxes:owner?Object.values(state.boxes).filter(row=>row.owner===owner).sort((a,b)=>b.time-a.time).map(viewBox):[],
        purchases:owner?Object.values(state.purchases).filter(p=>p.owner===owner && ['paid','review','reserved'].includes(p.status))
          .map(({id,offer,tx,status,boxes})=>({id,offer,tx,status,boxes})):[],
        stats:{
          purchases:Object.values(state.purchases).filter(row=>row.status==='paid').length,
          gifts:Object.values(state.offers).filter(row=>row.kind==='gift').length,
          opened:Object.values(state.boxes).filter(row=>row.state==='opened').length
        }
      };
    });
  }
  getOffer(owner,id) {
    const state=this.store.snapshot(), offer=look(state,id);
    check(!offer.boxes,'This offer is unavailable.',404);
    if(offer.kind==='gift' && offer.targets.length && offer.owner!==owner && !offer.targets.includes(owner)) {
      check(!owner,'This gift is addressed to a different wallet.',404);
      return {id,kind:'gift',chain:offer.chain,private:true};
    }
    const now=this.now();
    const view=publicOffer(offer,now,owner);
    if (offer.kind==='gift' && view.mine) view.tracking=giftTracking(state,offer,true);
    if (['gift','campaign'].includes(offer.kind) && view.box && state.boxes[view.box]?.owner!==owner) {
      view.box=null;
      view.forwarded=true;
    }
    if (offer.kind==='campaign') {
      view.campaign.rewards=campaignRewards(offer.items);
      view.campaign.requirementMet=Boolean(owner && view.allowed && this.campaignTask(state,offer,owner));
      if (view.mine) {
        view.campaign.totals=giftTracking(state,offer).totals;
        view.campaign.releasable=offer.method==='raffle' && (now<offer.end || !offer.draw)?0:
          Math.max(0,offer.left-view.campaign.awaitingWinners);
      }
    }
    return {...view,
      verificationNeeded:Boolean(owner && owner!==offer.owner && (offer.requireVerified || offer.task==='verified') &&
        !state.walletProfiles?.[owner]?.verifiedAt)};
  }

  async draft(owner,body,origin,fundingPlan=null) {
    const {member}=this.trading.member(owner);
    const kind=body.kind;
    check(TYPES.includes(kind),'Choose a gift, basket, box or campaign.');
    const chain=network(body.chain);
    const maximumItems=kind==='mystery'?12:20;
    check(Array.isArray(body.items) && body.items.length>0 && body.items.length<=maximumItems,'Select a set of stocked assets.');
    check(kind!=='basket'||body.items.length>=2,'A basket contains at least two assets.');
    const items=[];
    for(const input of body.items) {
      const listing=await this.trading.resolve(chain,input.asset);
      check(listing.tradeable,'This asset is unavailable.');
      await this.trading.gateway.eligible(listing);
      const qty=amount(input.amount,listing.decimals,'quantity per box');
      const cap=input.feeReserve==null?null:amount(input.feeReserve,listing.decimals,'delivery fee reserve',true);
      check(cap===null || ['gift','campaign'].includes(kind) || (kind==='basket' && fundingPlan),
        'Delivery reserve is unavailable for this offer.');
      items.push({listing,qty:decimal(qty),...(cap===null?{}:{feeReserve:decimal(cap)}),
        ...(kind==='mystery'?{left:whole(input.count,1,200,'Box count')}:{})});
    }
    if(kind!=='mystery')check(new Set(items.map(row=>row.listing.id)).size===items.length,'Add each token once.');
    const now=this.now();
    const terms=offerTerms(owner,{...body,chain},items,now);
    const {title,count,end,price,targets,method,task}=terms;
    const id=token(24);
    const expires=now+5*60000;
    const pledge=new Map();
    for(const row of items) {
      const value=boxUnits(row)*BigInt(kind==='mystery'?row.left:count);
      pledge.set(row.listing.id,(pledge.get(row.listing.id)||0n)+value);
    }
    const pledgeLines=[...pledge].map(([id,qty])=>({asset:id,units:String(qty)}));
    const balances=await this.trading.balances(owner);
    const state=this.store.snapshot();
    check(canReserve(state,balances,owner,chain,pledgeLines,fundingPlan),
      'The selected stock balance is unavailable. Refresh your balance and try again.',409);
    if (kind==='gift' && targets.length===1 && chain!=='solana') {
      for (const item of items.filter(item=>item.feeReserve!=null)) {
        const {fee}=await this.trading.transferQuote(member.id,{listing:item.listing,chain,input:item.qty,to:targets[0]});
        if (fee>gatewayNumber(item.feeReserve,true)) {
          const error=new AppError('True Markets quoted a delivery fee of '+decimal(fee)+' '+item.listing.symbol+
            '. Increase the delivery fee limit.',409);
          error.deliveryQuote={asset:item.listing.id,amount:decimal(fee),symbol:item.listing.symbol};
          throw error;
        }
        item.quotedFee=decimal(fee);
      }
    }
    const message=authorizationText(origin,owner,'Authorize a funded Fleck '+kind,[
      title, 'Network: '+NETWORKS[chain].name, 'Up to '+count+' boxes'+(end===null?'':' until '+new Date(end).toISOString()),
      ...pledgeLines.map(line=>'Reserve '+decimal(line.units)+' '+items.find(item=>item.listing.id===line.asset).listing.symbol+' ('+line.asset+')'),
      price?'Price per box: '+price+' '+NETWORKS[chain].stable:'Release the reserved assets on claim.',
      fundingPlan && kind==='basket'?'Seal the boxes for '+owner:
        targets.length?'Recipients: '+targets.join(', '):'Delivery: To wallets eligible under this offer.',
      ...(terms.requireVerified?['Require verified Fleck wallets.']:[]),
      ...items.filter(item=>item.feeReserve!=null).map(item=>item.listing.symbol+' per box: deliver '+item.qty+
        ', use up to '+item.feeReserve+' of the reserved quantity for delivery'),
      ...(items.some(item=>item.feeReserve==null)?['A quoted delivery fee can use available units of the delivered asset.']:[]),
      ...(kind==='campaign'?['Starts: '+new Date(terms.start).toISOString(),
        'Selection: '+method,'Campaign task: '+task]:[])
    ],id,expires);
    const approval={id,owner,...terms,items,pledgeLines,message,expires,fundingPlan};
    this.store.update(state => {
      for(const [key,draft] of Object.entries(state.drafts))if(draft.expires<=now)delete state.drafts[key];
      state.drafts[id]=approval;
    });
    return offerApproval(approval);
  }
  async publish(owner,id,signature) {
    return this.trading.locked(owner,async()=>{
      const state=this.store.snapshot();
      const existing=state.offers[id];
      if(existing?.owner===owner)return existing.boxes?{id,boxes:existing.boxes}:publicOffer(existing,this.now(),owner);
      const draft=state.drafts[id];
      check(draft?.owner===owner && draft.expires>this.now() && matchesSignature(owner,draft.message,signature),
        'Approve the offer in your wallet.',403);
      const balance=await this.trading.balances(owner);
      return this.store.update(state=>{
        check(state.drafts[id],'The approval was already used.',409);
        check(!draft.fundingPlan || state.giftPlans[draft.fundingPlan]?.draft===id,
          'Review the latest delivery amounts before sealing.',409);
        check(canReserve(state,balance,owner,draft.chain,draft.pledgeLines,draft.fundingPlan),
          'Your available balances changed before publication.',409);
        const {message,expires,pledgeLines,fundingPlan,...offer}=draft;
        const seed=token(32);
        Object.assign(offer,{claims:{},entries:{},left:offer.count,time:this.now(),seed,commitment:hash(seed+':'+id),draw:null});
        for(const line of pledgeLines) {
          if (fundingPlan) delete state.holds[giftHold(fundingPlan,line.asset)];
          state.holds[holdingsId(offer,line.asset)]={owner,chain:offer.chain,asset:line.asset,units:line.units};
        }
        if (offer.kind==='gift' && offer.targets.length && offer.start<=this.now() && offer.end==null) {
          offer.direct=true;
          for (const recipient of offer.targets) claimBox(state,offer,recipient,this.now());
        }
        if (fundingPlan) {
          const plan=state.giftPlans[fundingPlan];
          Object.assign(plan,{status:'sealed',offer:id});
          if (plan.recipe) {
            const recipe=state.basketRecipes[plan.recipe];
            offer.left=0;
            offer.boxes=Array.from({length:plan.terms.count},()=>boxRecord(state,offer,owner,offer.items,this.now()));
            plan.boxes=offer.boxes;
            if (owner!==recipe.owner) recipe.sold+=offer.boxes.length;
          }
        }
        state.offers[id]=offer;
        delete state.drafts[id];
        return offer.boxes?{id,boxes:offer.boxes}:publicOffer(offer,this.now(),owner);
      });
    });
  }

  campaignTask(state,offer,owner) {
    if(offer.task==='verified')return Boolean(state.walletProfiles?.[owner]?.verifiedAt);
    if(offer.task==='buy')return Object.values(state.transactions).some(row=>row.owner===owner && row.chain===offer.chain &&
      row.listing?.assetClass==='stock' && row.side==='buy' && row.status==='complete' && row.confirmed>=offer.start);
    if(offer.task==='open')return Object.values(state.boxes).some(row=>row.owner===owner && row.chain===offer.chain &&
      row.state==='opened' && row.delivered>=offer.start);
    return true;
  }
  claim(owner,id) {
    return this.store.update(state=>{
      const offer=look(state,id);
      check(['gift','campaign'].includes(offer.kind),'This offer uses its checkout.');
      check(offer.owner!==owner && (!offer.targets.length||offer.targets.includes(owner)),'This wallet is outside the recipient list.',403);
      if(offer.claims[owner])return {box:offer.claims[owner]};
      check(!offer.requireVerified || state.walletProfiles?.[owner]?.verifiedAt,'Verify your wallet to claim this gift.',403);
      if(offer.kind==='campaign') {
        check(this.campaignTask(state,offer,owner),'Complete the campaign task on this network first.',409);
        if(offer.method==='raffle') {
          if(!offer.draw) {
            check(availability(offer,this.now())==='available','Campaign entries have closed.',409);
            offer.entries[owner]??=this.now();
            return {entered:true};
          }
          check(offer.draw.winners.includes(owner),'There is no prize for this wallet.',409);
          return {box:claimBox(state,offer,owner,this.now())};
        }
      }
      check(availability(offer,this.now())==='available','This claim is outside its availability window.',409);
      return {box:claimBox(state,offer,owner,this.now())};
    });
  }
  draw(owner,id) {
    return this.store.update(state=>{
      const offer=look(state,id);
      check(offer.kind==='campaign' && offer.method==='raffle' && this.now()>=offer.end,'This raffle can be drawn after entries close.',409);
      if(!offer.draw) {
        const entries=Object.keys(offer.entries).sort();
        const winners=entries.map(entry=>[entry,hash(offer.seed+':'+offer.id+':'+entry)])
          .sort((a,b)=>a[1].localeCompare(b[1])).slice(0,offer.count).map(([entry])=>entry);
        offer.draw={entries,winners,seed:offer.seed};
      }
      return publicOffer(offer,this.now(),owner);
    });
  }
  release(owner,id) {
    return this.store.update(state=>{
      expirePurchases(state,this.now());
      const offer=look(state,id);
      check(offer.owner===owner && offer.left>0,'There are no unallocated boxes to release.',409);
      check(!Object.values(state.purchases).some(p=>p.offer===id && ['reserved','review'].includes(p.status)),
        'Resolve outstanding purchases before releasing stock.',409);
      const now=this.now();
      let free=offer.left;
      if(offer.kind==='campaign'&&offer.method==='raffle') {
        check(now>=offer.end && offer.draw,'Draw the raffle before releasing unused stock.',409);
        free-=remainingWinnerClaims(offer);
      }
      check(free>0,'The remaining boxes are allocated to winners.',409);
      for(const row of offer.items) {
        const count=offer.kind==='mystery'?row.left:free;
        decreaseHold(state,holdingsId(offer,row.listing.id),boxUnits(row)*BigInt(count));
        if(offer.kind==='mystery')row.left=0;
      }
      offer.left-=free;
      offer.end=Math.min(now,offer.end??now);
      return publicOffer(offer,now,owner);
    });
  }

  async checkout(owner,input,origin) {
    const current=look(this.store.snapshot(),input.offer);
    check(isSale(current) && current.owner!==owner,'Choose an offer from another wallet.');
    const seller=memberAddress(this.trading.member(current.owner).member,current.chain);
    check(seller,'The seller has no receiving address on this network.',409);
    const stable=await this.trading.stable(current.chain);
    const count=whole(input.count,1,20,'Box count');
    const payment=gatewayNumber(current.price)*BigInt(count);
    const id=token(20), tx=randomUUID(), seed=token(32);
    const order=this.store.update(state=>{
      const now=this.now();
      expirePurchases(state,now);
      const offer=look(state,input.offer);
      check(availability(offer,now)==='available' && offer.left>=count,'That many boxes are unavailable.',409);
      const inventory=offer.items.map(row=>row.left??0);
      const available=inventory.slice();
      const lines=[];
      for(let i=0;i<count;i++) {
        if(offer.kind==='mystery') {
          const pool=randomIndex(seed,id,i,available);
          available[pool]--;
          offer.items[pool].left--;
          lines.push({ pool,items:[offer.items[pool]] });
        } else lines.push({items:offer.items});
      }
      offer.left-=count;
      const commitment=hash(seed+':'+id+':'+JSON.stringify(inventory));
      const row={id,owner,offer:offer.id,tx,lines,status:'reserved',expires:now+90000,seed,inventory,commitment,boxes:[]};
      state.purchases[id]=row;
      return row;
    });
    try {
      const review=await this.trading.prepare(owner,{requestId:tx,chain:current.chain,side:'transfer',
        asset:stable.id,amount:decimal(payment),to:seller},origin,
      {purpose:'checkout',group:id,label:'Buy '+count+' '+current.title+' '+(count===1?'box':'boxes')+' · '+order.commitment});
      this.store.update(state=>{
        const purchase=state.purchases[id];
        check(purchase.status==='reserved' && purchase.expires>this.now(),'This checkout expired.',409);
        Object.assign(purchase,{status:'review',expires:review.expires});
      });
      return {id,review,commitment:order.commitment};
    } catch(error) {
      this.store.update(state=>{state.purchases[id].expires=0;expirePurchases(state,this.now());});
      throw error;
    }
  }
  purchase(owner,tx) {
    if(tx.purpose!=='checkout'||tx.status!=='complete')return null;
    return this.store.update(state=>{
      const row=state.purchases[tx.group];
      check(row?.owner===owner && row.tx===tx.id,'This purchase could not be reconciled.',409);
      if(row.status==='paid')return {id:row.id,boxes:row.boxes};
      check(row.status==='review','This purchase has a conflicting state.',409);
      const offer=look(state,row.offer);
      const now=this.now();
      row.boxes=row.lines.map((line,index)=>boxRecord(state,offer,owner,line.items,now,offer.kind==='mystery'?{
        commitment:row.commitment,id:row.id,seed:row.seed,inventory:row.inventory,index,pool:line.pool
      }:null));
      row.status='paid';
      return {id:row.id,boxes:row.boxes};
    });
  }

  box(owner,id) { return viewBox(checkView(this.store.snapshot(),owner,id)); }

  prepareAssignment(owner,id,to,origin) {
    const recipient=address(to);
    check(recipient!==owner,'Choose another wallet address.');
    const request=token(24);
    const expires=this.now()+300000;
    return this.store.update(state=>{
      const box=checkView(state,owner,id);
      check(box.state==='sealed','Only sealed boxes can be sent.',409);
      const message=authorizationText(origin,owner,'Send a Fleck box',[
        'Box: '+box.title+' ('+id+')','Network: '+NETWORKS[box.chain].name,'Recipient: '+recipient
      ],request,expires);
      for(const [key,draft] of Object.entries(state.assignments))if(draft.expires<=this.now())delete state.assignments[key];
      state.assignments[request]={id,owner,recipient,message,expires};
      return {id:request,message,expires};
    });
  }
  assign(owner,request,signature) {
    return this.store.update(state=>{
      const draft=state.assignments[request];
      check(draft?.owner===owner && draft.expires>this.now() && matchesSignature(owner,draft.message,signature),
        'Approve the sealed box transfer in your wallet.',403);
      const box=checkView(state,owner,draft.id);
      check(box.state==='sealed','Only sealed boxes can be sent.',409);
      box.owner=draft.recipient;
      delete state.assignments[request];
      return {id:box.id,recipient:box.owner};
    });
  }

  async open(owner,id,origin,recipient) {
    return this.trading.locked('box:'+id,async()=>{
      const box=checkView(this.store.snapshot(),owner,id);
      if(box.state==='opened')return viewBox(box);
      const offer=look(this.store.snapshot(),box.offer);
      const receiving=box.chain==='solana'?box.receiving || destination('solana',recipient):owner;
      if (box.chain==='solana' && !box.receiving) {
        this.store.update(state=>{ checkView(state,owner,id).receiving=receiving; });
      }
      for(let i=0;i<box.items.length;i++) {
        const current=checkView(this.store.snapshot(),owner,id).items[i];
        if(current.status==='complete')continue;
        let status=current.tx && this.store.snapshot().transactions[current.tx];
        let tx=current.tx;
        try {
          if(!status || ['failed','preparing'].includes(status.status) || (status.status==='ready' && status.expires<=this.now())) {
            tx=randomUUID();
            this.store.update(state=>{
              const box=checkView(state,owner,id);
              box.state='opening';
              Object.assign(box.items[i],{status:'preparing',tx,problem:null,requestId:null});
            });
            status=await this.trading.prepare(offer.owner,{requestId:tx,chain:offer.chain,side:'transfer',
              asset:current.listing.id,amount:current.qty,to:receiving},origin,{purpose:'delivery',group:id,
              reservation:holdingsId(offer,current.listing.id),
              feeReserve:current.feeReserve==null?null:gatewayNumber(current.feeReserve,true)});
          }
          if(status.status==='ready') {
            status=await this.trading.execute(offer.owner,tx,null,true);
            if(OPEN_TRANSACTIONS.includes(status.status))status=await this.trading.refresh(offer.owner,tx);
          } else if(OPEN_TRANSACTIONS.includes(status.status)) {
            status=await this.trading.resumeDelivery(offer.owner,tx);
          }
          this.store.update(state=>{
            const item=checkView(state,owner,id).items[i];
            Object.assign(item,{status:status.status,received:status.received,explorer:status.explorer,
              problem:status.status==='failed'?'True Markets marked the transfer failed. Check delivery to retry.':status.problem??null,
              requestId:status.requestId??null});
          });
          if(status.status!=='complete')break;
        } catch(error) {
          this.store.update(state=>{
            const problem=error?.status===503?'True Markets is temporarily unavailable. Check delivery again.':
              error instanceof AppError?error.message:'Delivery status is temporarily unavailable.';
            Object.assign(checkView(state,owner,id).items[i],{status:'pending',problem,requestId:error?.requestId??null});
          });
          break;
        }
      }
      return this.store.update(state=>{
        const updated=checkView(state,owner,id);
        if(updated.items.every(item=>item.status==='complete')) {
          updated.state='opened';
          updated.delivered=this.now();
        }
        return viewBox(updated);
      });
    });
  }
}
