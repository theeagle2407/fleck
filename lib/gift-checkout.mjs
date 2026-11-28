import { randomUUID } from 'node:crypto';
import { AppError, amount, check, decimal, network, whole } from './domain.mjs';
import { gatewayNumber, uuid } from './gateway.mjs';
import { giftHold, transactionView } from './trading.mjs';
import { offerApproval, offerTerms } from './commerce.mjs';
import { NETWORKS } from '../public/networks.js';
import { basketCreatorFee, BASKET_BOX_LIMIT } from '../public/basket-rules.js';

const pending = ['pending','submitting','unknown'];
const started = [...pending,'complete'];

function getPlan(state,owner,id) {
  const plan=state.giftPlans?.[id];
  check(plan?.owner===owner,'This gift checkout is unavailable.',404);
  return plan;
}
function completedDebit(state,plan) {
  const entries=plan.fee?[...plan.items,plan.fee]:plan.items;
  return entries.reduce((total,entry)=>{
    const row=state.transactions[entry.tx];
    return total+(row?.status==='complete'?gatewayNumber(row.debit,true):0n);
  },0n);
}
function canEdit(state,plan) {
  return plan.status==='open' &&
    !plan.items.some(item=>started.includes(state.transactions[item.tx]?.status)) &&
    !started.includes(state.transactions[plan.fee?.tx]?.status);
}
function unitsPerBox(item,filled,count) {
  const precision=10n**BigInt(18-item.listing.decimals);
  return gatewayNumber(filled)/BigInt(count)/precision*precision;
}
function view(state,plan) {
  const {id,terms,status,offer,total,items}=plan;
  const fee=plan.fee && state.transactions[plan.fee.tx];
  return {id,chain:terms.chain,title:terms.title,theme:terms.theme,note:terms.note,count:terms.count,
    kind:terms.kind,status,offer,total,recipe:plan.recipe,boxes:plan.boxes,
    editable:canEdit(state,plan),maximum:plan.maximum,approvedDebit:decimal(completedDebit(state,plan)),
    ...(plan.fee?{fee:{amount:plan.fee.amount,status:fee?.status??'unquoted',explorer:fee?.explorer}}:{}),
    items:items.map(({listing,perBox,spend,tx})=>{
      const row=state.transactions[tx];
      return {listing,perBox,spend,tx,status:row?.status??'unquoted',received:row?.received,explorer:row?.explorer,
        ...(row?.status==='complete'?{unitsPerBox:decimal(unitsPerBox({listing},row.received,terms.count))}:{})};
    })};
}

export class GiftCheckout {
  constructor(store,trading,commerce,now) {
    this.store=store;
    this.trading=trading;
    this.commerce=commerce;
    this.now=now;
  }
  get(owner,id) {
    const state=this.store.snapshot();
    return view(state,getPlan(state,owner,id));
  }
  active(owner) {
    if (!owner) return [];
    const state=this.store.snapshot();
    return Object.values(state.giftPlans??{}).filter(plan=>plan.owner===owner && plan.status==='open')
      .sort((a,b)=>b.created-a.created).slice(0,10).map(plan=>view(state,plan));
  }
  createBasket(owner,body,recipe) {
    const count=whole(body.count,1,BASKET_BOX_LIMIT,'Box count');
    return this.create(owner,{requestId:body.requestId,count,chain:recipe.chain,title:recipe.title,
      theme:recipe.theme,note:recipe.note,price:recipe.price,maximum:body.maximum,
      items:recipe.items.map(item=>({asset:item.listing.id,weight:item.weight,amount:item.perBox}))},recipe);
  }
  async create(owner,body,recipe=null) {
    this.trading.enabled();
    const id=body.requestId;
    check(uuid.test(id || ''),'A gift checkout request ID is required.');
    const existing=this.store.snapshot().giftPlans?.[id];
    if (existing) return this.get(owner,id);
    const chain=network(body.chain);
    const cfg=NETWORKS[chain];
    check(Array.isArray(body.items) && body.items.length>0 && body.items.length<=20 &&
      body.items.every(item=>typeof item?.asset==='string') &&
      new Set(body.items.map(item=>item.asset)).size===body.items.length,
    'Choose up to 20 different stock tokens.');
    const now=this.now();
    const terms=offerTerms(owner,{...body,kind:recipe?'basket':'gift',chain},body.items,now);
    const items=[];
    let total=0n;
    for (const input of body.items) {
      const listing=await this.trading.resolve(chain,input.asset);
      check((recipe || listing.assetClass==='stock') && listing.tradeable && listing.status==='active',
        'An asset in this checkout is unavailable to buy.');
      await this.trading.gateway.eligible(listing);
      const perBox=amount(input.amount,cfg.decimals,'amount per gift');
      const spend=perBox*BigInt(terms.count);
      amount(decimal(spend),cfg.decimals,'stock order amount');
      total+=spend;
      items.push({listing,perBox:decimal(perBox),spend:decimal(spend),tx:null,...(recipe?{weight:input.weight}:{})});
    }
    const precision=10n**BigInt(18-cfg.decimals);
    const feeUnits=recipe && recipe.owner!==owner?basketCreatorFee(total/precision)*precision:0n;
    const fee=feeUnits>0n?{amount:decimal(feeUnits),to:recipe.payout,tx:null}:null;
    const maximum=body.maximum==null || body.maximum===''?null:amount(body.maximum,cfg.decimals,'checkout limit');
    check(maximum===null || maximum>=total+feeUnits,
      'Your checkout limit must cover the subtotal and any creator payment.',409);
    return this.store.update(state=>{
      state.giftPlans ??= {};
      state.giftPlans[id] ??= {id,owner,terms,total:decimal(total),items,status:'open',created:now,
        ...(recipe?{recipe:recipe.id,fee}:{}),...(maximum!==null?{maximum:decimal(maximum)}:{})};
      return view(state,getPlan(state,owner,id));
    });
  }
  async nextTrade(owner,plan,entry,origin,isFee) {
    const state=this.store.snapshot();
    const current=state.transactions[entry.tx];
    if (current && (pending.includes(current.status) || (current.status==='ready' && current.expires>this.now()))) {
      return {trade:transactionView(current)};
    }
    await this.trading.register(owner);
    const {chain}=plan.terms;
    const cfg=NETWORKS[chain];
    const later=plan.items.filter(item=>item!==entry && state.transactions[item.tx]?.status!=='complete');
    let reservedAfter=later.length?await this.trading.checkLaterBuys(owner,chain,later):0n;
    if (plan.fee && !isFee) {
      const stable=await this.trading.stable(chain);
      const {member}=this.trading.member(owner);
      try {
        const {fee}=await this.trading.transferQuote(member.id,{
          listing:stable,chain,input:plan.fee.amount,to:plan.fee.to
        });
        reservedAfter+=gatewayNumber(plan.fee.amount)+fee;
      } catch(error) {
        if (!(error instanceof AppError)) throw error;
        throw new AppError('Creator payment quote · '+error.message,error.status);
      }
    }
    const approved=completedDebit(state,plan);
    const checkoutBudget=plan.maximum?gatewayNumber(plan.maximum)-approved-reservedAfter:null;
    const payment=isFee?entry.amount:entry.spend;
    check(checkoutBudget===null || checkoutBudget>=gatewayNumber(payment),plan.recipe?
      'This batch needs at least '+decimal(approved+reservedAfter+gatewayNumber(payment))+' '+cfg.stable+
        '. Checkout limit '+plan.maximum+' '+cfg.stable+'.':
      'This purchase exceeds the remaining checkout limit.',409);
    const asset=isFee?await this.trading.stable(chain):entry.listing;
    const tx=randomUUID();
    this.store.update(state=>{
      const saved=getPlan(state,owner,plan.id);
      const item=isFee?saved.fee:saved.items.find(row=>row.listing.id===entry.listing.id);
      item.tx=tx;
    });
    const trade=await this.trading.prepare(owner,{
      requestId:tx,chain,side:isFee?'transfer':'buy',asset:asset.id,amount:payment,
      ...(isFee?{to:entry.to}:{})
    },origin,{purpose:isFee?'basket-fee':'gift-buy',group:plan.id,checkoutKind:plan.terms.kind,checkoutBudget,reservedAfter,
      ...(plan.recipe?{batch:{count:plan.terms.count,approved:decimal(approved),maximum:plan.maximum}}:{}),
      label:isFee?'Creator fee for '+plan.terms.title:'Purchase for '+plan.terms.title+' · '+plan.terms.count+' box(es)'});
    return {trade};
  }
  async edit(owner,id,body) {
    return this.trading.locked('gift-plan:'+id,()=>this.trading.locked(owner,()=>this.store.update(state=>{
      const plan=getPlan(state,owner,id);
      check(canEdit(state,plan),'Amounts can be edited before the first payment is submitted.',409);
      const cfg=NETWORKS[plan.terms.chain];
      const count=plan.recipe?whole(body.count,1,BASKET_BOX_LIMIT,'Box count'):plan.terms.count;
      check(plan.recipe || (body.amounts && typeof body.amounts==='object' &&
        plan.items.every(item=>Object.hasOwn(body.amounts,item.listing.id))),
        'Enter a spend per gift for each stock.');
      let total=0n;
      for (const item of plan.items) {
        const perBox=amount(plan.recipe?item.perBox:body.amounts[item.listing.id],cfg.decimals,'amount per gift');
        const spend=perBox*BigInt(count);
        amount(decimal(spend),cfg.decimals,'stock order amount');
        total+=spend;
        this.invalidateQuote(state,item.tx);
        Object.assign(item,{perBox:decimal(perBox),spend:decimal(spend),tx:null});
      }
      const recipe=state.basketRecipes?.[plan.recipe];
      const precision=10n**BigInt(18-cfg.decimals);
      const fee=recipe && recipe.owner!==owner?basketCreatorFee(total/precision)*precision:0n;
      const maximum=body.maximum==null || body.maximum===''?null:amount(body.maximum,cfg.decimals,'checkout limit');
      check(maximum===null || maximum>=total+fee,'Your checkout limit must cover the subtotal and any creator payment.',409);
      this.invalidateQuote(state,plan.fee?.tx);
      plan.terms.count=count;
      plan.total=decimal(total);
      if (fee>0n) plan.fee={amount:decimal(fee),to:recipe.payout,tx:null};
      else delete plan.fee;
      if (maximum===null) delete plan.maximum;
      else plan.maximum=decimal(maximum);
      return view(state,plan);
    })));
  }
  invalidateQuote(state,id) {
    const row=state.transactions[id];
    if (row?.status==='ready' || row?.status==='preparing') {
      row.status='failed';
      row.problem='The checkout amounts changed. Review the new quote.';
      delete row.payloads;
    }
  }
  async next(owner,id,origin,deliveryFees) {
    return this.trading.locked('gift-plan:'+id,async()=>{
      const state=this.store.snapshot();
      const plan=getPlan(state,owner,id);
      check(plan.status==='open','This gift checkout is closed.',409);
      check(plan.terms.end==null || plan.terms.end>this.now(),'The claim period ended. Cancel this checkout to release its assets.',409);
      const next=plan.items.find(item=>state.transactions[item.tx]?.status!=='complete');
      if (next) return this.nextTrade(owner,plan,next,origin,false);

      const {terms}=plan;
      const items=plan.items.map(item=>{
        const perBox=unitsPerBox(item,state.transactions[item.tx].received,terms.count);
        check(perBox>0n,'Too little stock filled to cover the number of gifts. Cancel to keep the purchase in your balance.',409);
        const reserve=amount(deliveryFees?.[item.listing.id]??'0',item.listing.decimals,'delivery fee reserve',true);
        check(reserve<perBox,'Leave some '+item.listing.symbol+' for the recipient after delivery fees.',409);
        return {asset:item.listing.id,amount:decimal(perBox-reserve),feeReserve:decimal(reserve),weight:item.weight};
      });
      if (plan.fee && state.transactions[plan.fee.tx]?.status!=='complete') {
        return this.nextTrade(owner,plan,plan.fee,origin,true);
      }
      const draft=state.drafts[plan.draft];
      if (draft?.expires>this.now() && draft.items.every((item,i)=>item.feeReserve===items[i]?.feeReserve)) {
        return {draft:offerApproval(draft)};
      }
      const seal=await this.commerce.draft(owner,{
        ...terms,items,start:new Date(Math.max(terms.start,this.now())).toISOString(),
        end:terms.end==null?null:new Date(terms.end).toISOString()
      },origin,id);
      this.store.update(state=>{
        const saved=getPlan(state,owner,id);
        check(saved.status==='open','This gift checkout is closed.',409);
        delete state.drafts[saved.draft];
        saved.draft=seal.id;
      });
      return {draft:seal};
    });
  }
  async cancel(owner,id,onlyUnsubmitted=false) {
    return this.trading.locked('gift-plan:'+id,()=>this.trading.locked(owner,()=>this.store.update(state=>{
      const plan=getPlan(state,owner,id);
      check(plan.status==='open','This gift checkout is closed.',409);
      check(!onlyUnsubmitted || canEdit(state,plan),'This checkout already has a payment to resolve.',409);
      check(!plan.items.some(item=>pending.includes(state.transactions[item.tx]?.status)),
        'Wait for the submitted purchase to settle before cancelling.',409);
      const fee=plan.fee && state.transactions[plan.fee.tx];
      check(!fee || (!pending.includes(fee.status) && fee.status!=='complete'),
        'The creator fee has been submitted. Continue checkout to seal the boxes.',409);
      if (fee?.status==='ready') {
        fee.status='failed';
        fee.problem='Checkout cancelled.';
        delete fee.payloads;
      }
      plan.status='cancelled';
      for (const item of plan.items) {
        const trade=state.transactions[item.tx];
        if (trade?.status==='ready') {
          trade.status='failed';
          trade.problem='Gift checkout cancelled.';
          delete trade.payloads;
        }
        delete state.holds[giftHold(id,item.listing.id)];
      }
      if (plan.draft) delete state.drafts[plan.draft];
      return view(state,plan);
    })));
  }
}
