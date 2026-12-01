import { randomUUID } from 'node:crypto';
import { AppError, check, amount, decimal, network } from './domain.mjs';
import { destination, newSigner, gatewayNumber, signPayloads, uuid } from './gateway.mjs';
import { authorizationText, matchesSignature } from './wallets.mjs';
import { verifySaleCredit, verifyTransferAmounts } from './sale-receipt.mjs';
import { NETWORKS, EXPLORER_HASH, SOLANA_SIGNATURE, settlementAddress } from '../public/networks.js';

const ORDERS_PENDING = ['submitting','pending','unknown'];
const POLLABLE = [...ORDERS_PENDING,'complete','failed'];
const deadline = 50000;

function safeQuantity(value) {
  try { return gatewayNumber(value,true); } catch { return 0n; }
}
function same(value, expected) {
  return typeof value === 'string' && typeof expected === 'string' && value.toLowerCase() === expected.toLowerCase();
}
function chargedIn(value, asset) {
  return [asset.id,asset.address,asset.symbol].some(expected => same(value,expected));
}
function matchesTransfer(row, transfer) {
  return transfer.venue==='defi' && transfer.asset_id===row.listing.id && transfer.chain===row.chain &&
    transfer.qty_unit==='base' && settlementAddress(row.chain,transfer.to,row.to) &&
    gatewayNumber(transfer.qty)===gatewayNumber(row.input);
}
function unsubmittedMarketOrder(row, remote) {
  const unsubmitted=row.side!=='transfer' && !row.submissionAcknowledged && remote.status==='initialized' &&
    remote.venue==='defi' && remote.type==='market' && remote.side===row.side &&
    remote.asset_id===row.listing.id && (!remote.chain || remote.chain===row.chain) &&
    remote.qty_unit===(row.side==='buy'?'quote':'base') &&
    !remote.tx_hash && !remote.explorer_url &&
    (remote.executed_qty==null || /^0(?:\.0+)?$/.test(String(remote.executed_qty)));
  if (!unsubmitted) return false;
  try { return gatewayNumber(remote.qty)===gatewayNumber(row.input); } catch { return false; }
}
function quoteIssue(issues) {
  if (!Array.isArray(issues) || !issues.length) return null;
  const reasons=issues.filter(issue=>typeof issue==='string')
    .map(issue=>issue.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,135))
    .filter(Boolean).slice(0,3);
  if (reasons.some(issue=>/insufficient[ _-]+(?:balance|funds)/i.test(issue))) {
    return 'True Markets reported insufficient balance for this quote. Review the amount and fee.';
  }
  return reasons.length?'True Markets declined the quote. '+reasons.join(' · '):'True Markets could not price this quote.';
}
function operation(state, owner, id) {
  const entry=state.transactions[id];
  check(entry?.owner === owner, 'This transaction is unavailable for your wallet.', 404);
  return entry;
}
export function receiptLink(chain, response) {
  const pattern=chain==='solana'?SOLANA_SIGNATURE:EXPLORER_HASH;
  if (pattern.test(response.tx_hash ?? '')) return NETWORKS[chain].explorer+'/tx/'+response.tx_hash;
  try {
    const url = new URL(response.explorer_url);
    const hash = url.pathname.match(/^\/tx\/([a-z0-9]+)\/?$/i)?.[1];
    if (url.origin === NETWORKS[chain].explorer && pattern.test(hash ?? '')) return url.origin+'/tx/'+hash;
  } catch {}
  return null;
}
export const giftHold = (plan,asset) => 'gift-buy:'+plan+':'+asset;

export function memberAddress(member,chain) {
  return member.wallets.find(item=>item.family===(NETWORKS[chain].family || 'evm'))?.address ?? null;
}
export function spendable(state, balances, owner, chain, asset, ...ignoredHolds) {
  const actual = balances.filter(row => row.chain===chain && row.venue==='defi' && row.asset_id===asset)
    .reduce((n,row) => n+safeQuantity(row.available),0n);
  const reserved = Object.entries(state.holds).filter(([id,row]) =>
    !ignoredHolds.includes(id) && row.owner===owner && row.chain===chain && row.asset===asset
  ).reduce((n,[,row]) => n+BigInt(row.units),0n);
  return actual > reserved ? actual-reserved : 0n;
}
function reserveDebit(state, row, balances) {
  const {id, owner, chain, costAsset, reservation}=row;
  const debit=BigInt(row.holdCost);
  const holdId='tx:'+id;
  if (reservation) {
    const quantity=gatewayNumber(row.input);
    const fee=debit-quantity;
    const held=state.holds[reservation];
    const allowance=row.feeReserve==null?null:BigInt(row.feeReserve);
    const reserved=quantity+(allowance??0n);
    check(held?.owner===owner && held.asset===costAsset && held.chain===chain &&
      BigInt(held.units)>=reserved && spendable(state,balances,owner,chain,costAsset,reservation,holdId)>=
        (allowance===null?quantity:debit),
      'The box reservation has changed.',409);
    if (allowance===null) {
      check(fee>=0n && spendable(state,balances,owner,chain,costAsset,holdId)>=fee,
        'The sender’s trading balance cannot cover the delivery fee.',409);
      if (fee>0n) state.holds[holdId]={owner,chain,asset:costAsset,units:String(fee)};
    } else {
      check(fee>=0n && fee<=allowance,'The current delivery fee exceeds this gift’s reservation.',409);
    }
  } else {
    const required=debit+BigInt(row.reservedAfter??0);
    check(spendable(state,balances,owner,chain,costAsset)>=required,
      'The available balance changed. Review this transaction again.',409);
    state.holds[holdId]={owner,chain,asset:costAsset,units:String(debit)};
  }
  row.status='submitting';
  if(row.side==='transfer')delete row.payloads;
}
export function decreaseHold(state, id, qty) {
  const row=state.holds[id];
  if (!row) return;
  const left=BigInt(row.units)-BigInt(qty);
  check(left>=0n,'The stock reservation is inconsistent.',409);
  if (left===0n) delete state.holds[id]; else row.units=String(left);
}
export function transactionView(row) {
  const { payloads, holdCost, reservation, reservedAfter, feeReserve, submissionAcknowledged, ...rest }=row;
  return rest;
}

export class Trading {
  constructor(store,gateway,now=Date.now,fetchReceipt=fetch) {
    this.store=store;
    this.gateway=gateway;
    this.now=now;
    this.fetchReceipt=fetchReceipt;
    this.locks=new Map();
  }
  async locked(key,work) {
    const previous=this.locks.get(key) ?? Promise.resolve();
    let release;
    const next=new Promise(resolve => { release=resolve; });
    this.locks.set(key,next);
    await previous;
    try { return await work(); }
    finally {
      release();
      if (this.locks.get(key)===next) this.locks.delete(key);
    }
  }
  enabled() {
    check(this.gateway.config,'Stock purchases need a True Markets connection. Set up Gateway on the host.',503);
  }
  member(owner) {
    this.enabled();
    const member=this.store.snapshot().accounts[owner];
    check(member?.member,'Choose Add funds to set up your True Markets balance.',409);
    return member;
  }
  async register(owner) {
    this.enabled();
    return this.locked(owner,async () => {
      const user=this.store.update(state => {
        const user=state.accounts[owner];
        if (!user.key) user.key=newSigner(this.gateway.config.vault,owner);
        return user;
      });
      if (user.member) return user.member.wallets;
      const reference='unseal_' + owner.slice(2) + '_' + user.key.publicKey.slice(-16);
      const member=await this.gateway.register(reference,user.key).catch(async error => {
        if (error.status!==503) throw error;
        await new Promise(resolve => setTimeout(resolve,1500));
        return this.gateway.register(reference,user.key);
      });
      check(member.wallets.some(item=>item.family==='evm'),'A funded EVM address is unavailable.',503);
      this.store.update(state => { state.accounts[owner].member=member; });
      return member.wallets;
    });
  }
  async balances(owner) {
    const member=this.member(owner).member;
    const response=await this.gateway.customer('/balances',member.id);
    check(Array.isArray(response.data),'Trading balances are unavailable.',502);
    return response.data;
  }
  async account(owner) {
    const account=this.store.snapshot().accounts[owner];
    if (!account?.member) return { fundAddress:null, fundAddresses:{}, balances:[] };
    const balances=await this.balances(owner);
    const snapshot=this.store.snapshot();
    return {
      fundAddress: memberAddress(account.member,'base'),
      fundAddresses:Object.fromEntries(Object.keys(NETWORKS).map(chain=>[chain,memberAddress(account.member,chain)])),
      balances: balances.filter(row => row.venue==='defi' && Object.hasOwn(NETWORKS,row.chain) &&
        uuid.test(row.asset_id || '') && typeof row.symbol==='string').map(row => ({
        id:row.asset_id, chain:row.chain, symbol:row.symbol,
        available:decimal(spendable(snapshot,balances,owner,row.chain,row.asset_id)),
        balance:decimal(safeQuantity(row.total ?? row.available))
      }))
    };
  }
  async catalog() {
    const result=await this.gateway.catalog();
    return { ...result, assets: result.assets.filter(item => Object.hasOwn(NETWORKS,item.chain)) };
  }
  async resolve(chain,id) {
    const item=(await this.catalog()).assets.find(candidate=>candidate.chain===chain && candidate.id===id);
    check(item,'Choose a listed asset on the selected network.',404);
    return item;
  }
  async stable(chain) {
    const stable=(await this.catalog()).assets.find(item=>item.chain===chain &&
      settlementAddress(chain,item.address,NETWORKS[chain].stableAddress));
    check(stable,'The settlement token is unavailable on this network.',502);
    return stable;
  }

  async marketQuote(memberId,listing,stable,side,qty) {
    const buy=side==='buy';
    const request=await this.gateway.customer('/orders',memberId,'POST',{
      asset_id:listing.id,chain:listing.chain,qty:decimal(qty),qty_unit:buy?'quote':'base',
      type:'market',side,venue:'defi'
    });
    const quote=request.quote;
    const issue=quoteIssue(quote?.issues);
    check(!issue,listing.symbol+' · '+issue,409);
    check(request.status==='initialized' && request.venue==='defi' && quote &&
      gatewayNumber(quote.qty)===qty && chargedIn(quote.quote_asset,stable) &&
      [listing.id,listing.address,listing.symbol,listing.priceId].some(value=>same(quote.base_asset,value)),
    'The quote did not match the selected settlement token or order size.',502);
    const fee=gatewayNumber(quote.fee,true);
    const feeAsset=fee===0n || chargedIn(quote.fee_asset,stable)?stable.symbol:
      chargedIn(quote.fee_asset,listing)?listing.symbol:null;
    check(feeAsset,'The quoted fee token is unavailable.',502);
    const denomination=buy?stable.symbol:listing.symbol;
    const total=qty+(feeAsset===denomination?fee:0n);
    const output=decimal(gatewayNumber(quote.qty_out));
    check(uuid.test(request.order_id || '') && Array.isArray(request.payloads) && request.payloads.length>0,
      'The provider did not return an unsigned transaction.',502);
    return {request,fee,feeAsset,denomination,total,output,quoted:{
      upstreamId:request.order_id,estimated:output,receive:buy?listing.symbol:stable.symbol,
      debit:decimal(total),route:request.route_reason
    }};
  }

  async checkLaterBuys(owner,chain,items) {
    const stable=await this.stable(chain);
    const memberId=this.member(owner).member.id;
    const quotes=await Promise.all(items.map(({listing,spend})=>
      this.marketQuote(memberId,listing,stable,'buy',gatewayNumber(spend))));
    return quotes.reduce((sum,{total})=>sum+total,0n);
  }
  async transferQuote(memberId,{listing,chain,input,to}) {
    const request=await this.gateway.customer('/transfers',memberId,'POST',{
      asset_id:listing.id,qty:input,qty_unit:'base',to
    });
    check(request.status==='awaiting_signature' && uuid.test(request.id || '') &&
      Array.isArray(request.payloads) && request.payloads.length>0 && matchesTransfer({listing,chain,input,to},request),
      'The transfer quote did not match your wallet, token or amount.',502);
    return {request,fee:gatewayNumber(request.fee,true)};
  }

  async prepare(owner,body,origin,system=null) {
    check(uuid.test(body.requestId || ''),'A transaction request ID is required.');
    return this.locked(owner,async () => {
      const current=this.store.snapshot().transactions[body.requestId];
      if (current) return transactionView(operation(this.store.snapshot(),owner,body.requestId));
      const provider=this.member(owner).member;
      const chain=network(body.chain);
      check(memberAddress(provider,chain),'This account has no funding address on '+NETWORKS[chain].name+'.',409);
      const listing=await this.resolve(chain,body.asset);
      check(['buy','sell','transfer'].includes(body.side),'Choose Buy, Sell or Send.');
      const transfer=body.side==='transfer';
      const buy=body.side==='buy';
      check(transfer || (listing.tradeable && (!buy || listing.status==='active')),'This listing is unavailable for that order.');
      const stable=transfer?null:await this.stable(chain);
      check(transfer || listing.id!==stable.id,'Choose a stock or token to trade.');
      const qty=amount(body.amount,buy?NETWORKS[chain].decimals:listing.decimals);
      const to=transfer?destination(chain,body.to):null;
      if (!system || body.side!=='transfer') await this.gateway.eligible(listing);
      const debitAsset=buy?stable:listing;
      const costAsset=debitAsset.id;
      const sourceBalances=await this.balances(owner);
      const available=spendable(this.store.snapshot(),sourceBalances,owner,chain,costAsset,system?.reservation);
      const limit=system?.purpose==='gift-buy'?available-(system.reservedAfter??0n):
        buy && body.limit!=null && body.limit!==''?amount(body.limit,NETWORKS[chain].decimals,'spend limit'):
        buy?available:qty;
      check(available>=qty,!system && !transfer?'Available to '+(buy?'spend':'sell')+' '+decimal(available)+' '+debitAsset.symbol+
        '. Enter a smaller amount.':'Add funds to cover the requested amount.',409);
      check(limit>=qty,system?.purpose==='gift-buy'?'Add funds to cover the remaining checkout.':
        'The spend limit must cover the requested purchase.',system?.purpose==='gift-buy'?409:400);
      const row={
        id:body.requestId, owner, chain, listing, side:body.side, input:decimal(qty), maximum:decimal(limit), to,
        purpose:system?.purpose ?? (transfer?'send':'trade'), group:system?.group ?? null, checkoutKind:system?.checkoutKind,
        reservation:system?.reservation ?? null, status:'preparing', time:this.now(), costAsset,
        ...(system?.feeReserve!=null?{feeReserve:String(system.feeReserve)}:{}),
        ...(system?.reservedAfter?{reservedAfter:String(system.reservedAfter)}:{})
      };
      this.store.update(state => {
        check(!state.transactions[row.id],'This transaction ID is already in use.',409);
        state.transactions[row.id]=row;
      });
      let request;
      try {
        let fee, feeAsset, total, output, denomination, quoted;
        if (transfer) {
          ({request,fee}=await this.transferQuote(provider.id,row));
          check(row.feeReserve==null || fee<=BigInt(row.feeReserve),
            'True Markets quoted a delivery fee above this gift’s reserved amount.',409);
          denomination=listing.symbol;
          feeAsset=listing.symbol;
          total=qty+fee;
          // The offer authorizes a bounded number of tokens. The quoted transfer fee can come from
          // the seller's unreserved balance. The receipt records what the recipient actually received.
          quoted={ upstreamId:request.id, debit:decimal(total) };
        } else {
          ({request,fee,feeAsset,total,denomination,output,quoted}=
            await this.marketQuote(provider.id,listing,stable,body.side,qty));
          if (!system) check(total<=available,
            'This quote needs '+decimal(total)+' '+denomination+'. Available '+decimal(available)+' '+denomination+'.',409);
          check(!buy || total<=limit,system?.purpose==='gift-buy'?
            'Add funds to cover the quoted amount and fee.':
            'This quote totals '+decimal(total)+' '+denomination+', above your '+decimal(limit)+' '+denomination+' spend limit.',409);
        }
        const remainingDebit=total+BigInt(system?.reservedAfter??0);
        const batch=system?.batch && {count:system.batch.count,maximum:system.batch.maximum,
          estimate:decimal(gatewayNumber(system.batch.approved,true)+remainingDebit)};
        check(system?.checkoutBudget==null || total<=system.checkoutBudget,batch?
          'Estimated batch total '+batch.estimate+' '+denomination+
            ' exceeds your '+batch.maximum+' '+denomination+' checkout limit.':
          'This quote, including its fee, exceeds the remaining checkout limit.',409);
        check(!batch || available>=remainingDebit,
          'The remaining batch needs '+decimal(remainingDebit)+' '+denomination+
            '. Available '+decimal(available)+' '+denomination+'.',409);
        check(uuid.test(quoted.upstreamId || '') && Array.isArray(request.payloads) && request.payloads.length>0,
          'The provider did not return an unsigned transaction.',502);
        const expires=this.now()+deadline;
        const lines=[
          ...(system?.label ? [system.label] : []),
          'Network: '+NETWORKS[chain].name,
          'Action: '+(transfer?'Send':buy?'Buy':'Sell')+' '+listing.symbol,
          'Maximum debit: '+decimal(total)+' '+denomination,
          ...(transfer?['Recipient: '+to]:['Estimated receive: '+output+' '+quoted.receive]),
          'Quoted fee: '+decimal(fee)+' '+feeAsset,
          'Provider request: '+quoted.upstreamId
        ];
        const message=authorizationText(origin,owner,'Approve a Fleck transaction',lines,row.id,expires);
        return this.store.update(state => {
          const pendingRow=state.transactions[row.id];
          Object.assign(pendingRow,quoted,{fee:decimal(fee),feeAsset,denomination,expires,message,status:'ready',
            ...(batch?{batch}:{}),
            payloads:request.payloads,holdCost:String(total)});
          return transactionView(pendingRow);
        });
      } catch (error) {
        this.store.update(state => {
          const failed=state.transactions[row.id];
          failed.status='failed';
          failed.message=null;
          failed.problem=error instanceof AppError?error.message:'The quote could not be prepared.';
        });
        throw error;
      }
    });
  }

  async execute(owner,id,signature,system=false) {
    return this.locked(owner,async () => {
      const current=operation(this.store.snapshot(),owner,id);
      if (POLLABLE.includes(current.status)) return transactionView(current);
      check(current.status==='ready' && current.expires>this.now(),'The quote expired. Request a fresh review.',409);
      check(system ? current.purpose==='delivery' && current.reservation :
        current.purpose!=='delivery' && matchesSignature(owner,current.message,signature),
      'Approve this exact review in the connected wallet.',403);
      const member=this.member(owner);
      const balances=await this.balances(owner);
      if (this.gateway.visitorCountry && current.side!=='transfer') await this.gateway.eligible(current.listing);
      const signed=signPayloads(this.gateway.config,owner,member.key,current.payloads);
      this.store.update(state => {
        const row=operation(state,owner,id);
        check(row.status==='ready' && row.expires>this.now(),'The quote expired. Request a fresh review.',409);
        if(row.purpose==='checkout') {
          const order=state.purchases[row.group];
          check(order?.tx===id && order.status==='review' && order.expires>this.now(),'This checkout expired.',409);
        }
        if(['gift-buy','basket-fee'].includes(row.purpose)) {
          const plan=state.giftPlans?.[row.group];
          const authorized=plan?.status==='open' && plan.owner===owner && (row.purpose==='gift-buy'?
            plan.items.some(item=>item.tx===id):plan.fee?.tx===id &&
              plan.items.every(item=>state.transactions[item.tx]?.status==='complete'));
          check(authorized,'This checkout is no longer active.',409);
        }
        reserveDebit(state,row,balances);
      });
      return this.submit(current,member.member.id,signed);
    });
  }
  async submit(current, memberId, signed) {
    const {id,owner}=current;
    const path='/'+(current.side==='transfer'?'transfers':'orders')+'/'+current.upstreamId;
    try {
      const result=await this.gateway.customer(path+'/execute',memberId,'POST',{
        signatures:signed,auth_type:'api_key'
      });
      this.store.update(state => {
        const sent=state.transactions[id];
        if (sent.status==='submitting') sent.status='pending';
        sent.remoteStatus=result.status;
        if (result.tx_hash || result.explorer_url ||
          (result.status && !['initialized','awaiting_signature'].includes(result.status))) sent.submissionAcknowledged=true;
        delete sent.problem;
        delete sent.requestId;
      });
      return await this.reconcile(owner,id);
    } catch (error) {
      if (current.purpose!=='delivery' && [400,403,404,422].includes(error?.upstream)) {
        try {
          const remote=await this.gateway.customer(path,memberId);
          const upstream=remote.order_id ?? remote.id;
          const failed=['failed','rejected','canceled'].includes(remote.status);
          const draft=unsubmittedMarketOrder(current,remote) ||
            (current.side==='transfer' && remote.status==='awaiting_signature' && matchesTransfer(current,remote));
          if (upstream===current.upstreamId && (failed || draft)) {
            return this.store.update(state => {
              const sent=state.transactions[id];
              Object.assign(sent,{status:'failed',remoteStatus:remote.status,problem:'True Markets declined this request. Request a fresh quote.'});
              delete sent.payloads;
              delete state.holds['tx:'+id];
              return transactionView(sent);
            });
          }
        } catch {}
      }
      return this.store.update(state => {
        const sent=state.transactions[id];
        if (ORDERS_PENDING.includes(sent.status)) sent.status='unknown';
        if (error?.code==='already_submitted') sent.submissionAcknowledged=true;
        if (current.purpose==='delivery') {
          sent.problem=error instanceof AppError?error.message:'Delivery is awaiting confirmation.';
          sent.requestId=error?.requestId??null;
        }
        return transactionView(sent);
      });
    }
  }
  async resumeDelivery(owner,id) {
    return this.locked(owner,async()=>{
      const current=operation(this.store.snapshot(),owner,id);
      check(current.purpose==='delivery' && current.side==='transfer' && current.reservation &&
        uuid.test(current.upstreamId || ''),'This transfer is unavailable for delivery.',409);
      if (!ORDERS_PENDING.includes(current.status)) return transactionView(current);
      const member=this.member(owner);
      const remote=await this.gateway.customer('/transfers/'+current.upstreamId,member.member.id);
      if (remote.status!=='awaiting_signature') return this.recordStatus(owner,id,remote);
      check(remote.id===current.upstreamId && matchesTransfer(current,remote) &&
        gatewayNumber(remote.fee,true)===gatewayNumber(current.fee,true),
        'The saved delivery quote has changed. Contact support before retrying.',409);
      const balances=await this.balances(owner);
      const signed=signPayloads(this.gateway.config,owner,member.key,remote.payloads);
      this.store.update(state=>{
        const row=operation(state,owner,id);
        check(ORDERS_PENDING.includes(row.status) && row.upstreamId===remote.id,
          'Delivery status changed. Check again.',409);
        reserveDebit(state,row,balances);
      });
      // Gateway executes a transfer ID once. A concurrent repeat returns a conflict.
      return this.submit(current,member.member.id,signed);
    });
  }
  async refresh(owner,id) {
    return this.locked(owner,async()=>{
      const checked=await this.reconcile(owner,id);
      if(checked.side==='transfer' || checked.status!=='pending' || checked.remoteStatus!=='initialized')return checked;
      const state=this.store.snapshot();
      const current=operation(state,owner,id);
      if(current.expires<=this.now() || current.submissionAcknowledged || !Array.isArray(current.payloads) ||
        !state.holds['tx:'+id])return checked;
      const member=this.member(owner);
      if (this.gateway.visitorCountry && current.side!=='transfer') await this.gateway.eligible(current.listing);
      const signed=signPayloads(this.gateway.config,owner,member.key,current.payloads);
      if(current.expires<=this.now())return checked;
      // The buyer already approved this exact order. A repeat uses its original Gateway ID and debit.
      return this.submit(current,member.member.id,signed);
    });
  }
  async reconcile(owner,id) {
    let current=operation(this.store.snapshot(),owner,id);
    if (ORDERS_PENDING.includes(current.status)) {
      const user=this.member(owner).member.id;
      const transfer=current.side==='transfer';
      const found=await this.gateway.customer('/'+(transfer?'transfers':'orders')+'/'+current.upstreamId,user);
      current=await this.recordStatus(owner,id,found);
    }
    if (current.side==='sell' && current.status==='complete' && !current.proceeds && current.explorer) {
      const hash=new URL(current.explorer).pathname.split('/').pop();
      const account=this.store.snapshot().accounts[owner];
      const address=account?.member && memberAddress(account.member,current.chain);
      if (address) {
        const credit=await verifySaleCredit(current.chain,hash,address,this.fetchReceipt).catch(()=>null);
        if (credit) return this.store.update(state=>{
          const row=operation(state,owner,id);
          row.proceeds=credit;
          return transactionView(row);
        });
      }
    }
    return transactionView(current);
  }
  async recordStatus(owner,id,found) {
    const state=this.store.snapshot();
    const current=operation(state,owner,id);
    if (!ORDERS_PENDING.includes(current.status)) return transactionView(current);
    let verifiedCredit=null;
    if (current.purpose==='delivery' && current.feeReserve!=null && found.status==='completed' &&
      found.id===current.upstreamId && matchesTransfer(current,found)) {
      const requested=gatewayNumber(current.input);
      const received=gatewayNumber(found.received);
      if (received<requested) {
        // Some completed transfers deduct the fee from the quantity sent. Confirm the
        // original transfer's wallet movements before clearing the gift reservation.
        const explorer=receiptLink(current.chain,found);
        const sender=memberAddress(this.member(owner).member,current.chain);
        check(explorer && sender,'Awaiting the live on-chain receipt.',502);
        const hash=new URL(explorer).pathname.split('/').pop();
        const {debit,credit}=await verifyTransferAmounts(
          current.chain,hash,current.listing,sender,current.to,this.fetchReceipt);
        const spent=gatewayNumber(debit);
        check(gatewayNumber(credit)===received && spent>=requested && spent<=gatewayNumber(current.debit),
          'The transfer amount did not reconcile.',502);
        verifiedCredit=received;
      }
    }
    return this.store.update(state => {
      const latest=operation(state,owner,id);
      if (!ORDERS_PENDING.includes(latest.status)) return transactionView(latest);
      const transfer=latest.side==='transfer';
      const remoteId=transfer?found.id:found.order_id??found.id;
      check(remoteId===latest.upstreamId,'The provider returned a different transaction.',502);
      // An acknowledged or broadcast order must remain reserved until its settlement is known.
      if (['pending','active','cancel_pending','complete','completed'].includes(latest.remoteStatus) ||
        ['pending','active','cancel_pending','complete','completed'].includes(found.status) ||
        found.tx_hash || found.explorer_url) latest.submissionAcknowledged=true;
      latest.remoteStatus=found.status;
      const unsubmitted=unsubmittedMarketOrder(latest,found);
      const expired=latest.expires<=this.now() && unsubmitted;
      if (expired || ['failed','rejected','canceled'].includes(found.status)) {
        latest.status='failed';
        delete latest.payloads;
        delete latest.problem;
        delete latest.requestId;
        if (expired) latest.problem='True Markets confirms this quote was never submitted. Review a new quote or edit checkout.';
        delete state.holds['tx:'+id];
      } else if (found.status===(transfer?'completed':'complete')) {
        check(transfer?matchesTransfer(latest,found):
          found.asset_id===latest.listing.id && (!found.chain || found.chain===latest.chain) &&
          found.venue==='defi' && found.side===latest.side,
        'The settlement does not match the authorized transaction.',502);
        const filled=gatewayNumber(transfer?found.received:found.executed_qty);
        if(transfer) {
          const requested=gatewayNumber(latest.input);
          check(latest.feeReserve==null?filled<=requested:filled===requested || filled===verifiedCredit,
            'The transfer amount did not reconcile.',502);
        }
        const explorer=receiptLink(latest.chain,found);
        check(explorer,'Awaiting the live on-chain receipt.',502);
        latest.status='complete';
        latest.received=decimal(filled);
        latest.receivedAsset=latest.listing.symbol;
        latest.explorer=explorer;
        latest.confirmed=this.now();
        delete latest.payloads;
        delete latest.problem;
        delete latest.requestId;
        if (latest.purpose==='gift-buy') {
          state.holds[giftHold(latest.group,latest.listing.id)]={
            owner,chain:latest.chain,asset:latest.listing.id,units:String(filled)
          };
        }
        if (latest.reservation) decreaseHold(state,latest.reservation,
          gatewayNumber(latest.input)+BigInt(latest.feeReserve??0));
        delete state.holds['tx:'+id];
      } else latest.status=found.status==='initialized' && !unsubmitted?'unknown':'pending';
      return transactionView(latest);
    });
  }
  history(owner,{includeQuotes=true}={}) {
    return Object.values(this.store.snapshot().transactions)
      .filter(row=>row.owner===owner && row.purpose!=='delivery' &&
        (includeQuotes || POLLABLE.includes(row.status) && (row.status!=='failed' || row.remoteStatus)))
      .sort((a,b)=>b.time-a.time).slice(0,40).map(transactionView);
  }
}
