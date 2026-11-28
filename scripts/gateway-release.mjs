import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { id, parseUnits } from 'ethers';
import { amount, decimal, network } from '../lib/domain.mjs';
import { Gateway, gatewayNumber, loadGatewayConfig, uuid } from '../lib/gateway.mjs';
import { receiptLink } from '../lib/trading.mjs';
import { NETWORKS, EVM_ADDRESS, settlementAddress } from '../public/networks.js';
import { escapeText } from '../public/client.js';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function sample(assets, chain) {
  return assets.find(asset => asset.chain===chain && asset.assetClass==='stock' &&
    asset.tradeable && asset.status==='active');
}
async function preflight(gateway) {
  const {assets}=await gateway.catalog();
  let good=0;
  for (const [key, chain] of Object.entries(NETWORKS)) {
    try {
      const stock=sample(assets,key);
      const cash=assets.some(asset=>asset.chain===key && settlementAddress(key,asset.address,chain.stableAddress));
      requireValue(stock && cash,'Missing stock or settlement token.');
      await gateway.eligible(stock);
      const point=await gateway.price(stock.id);
      console.log(chain.name+' · '+chain.stable+' · '+point.symbol+' reference '+point.price);
      good++;
    } catch (error) { console.log(chain.name+' · '+error.message); }
  }
  requireValue(good>0,'Gateway did not validate a stock market from this host.');
  console.log('Gateway preflight passed.');
}
export async function quotePreview(gateway, session, [chainKey, ticker, spend]) {
  const chain=NETWORKS[network(chainKey)];
  const qty=amount(spend,chain.decimals,'stock spend');
  const term=ticker.toLowerCase();
  const {assets}=await gateway.catalog();
  const matches=assets.filter(listing=>listing.chain===chainKey && listing.assetClass==='stock' &&
    listing.tradeable && listing.status==='active' &&
    (listing.symbol.toLowerCase()===term || listing.id.toLowerCase()===term));
  requireValue(matches.length>0,'Choose an active stock ticker on '+chain.name+'.');
  requireValue(matches.length===1,'Several listings match. Use a listing ID:\n'+matches.map(
    listing=>listing.symbol+' · '+listing.name+' · '+listing.id).join('\n'));
  const listing=matches[0];
  await gateway.eligible(listing);
  const quote=await gateway.raw('/v1/gateway/quotes',{
    method:'POST',authorization:session.token,
    body:{asset_id:listing.id,qty:decimal(qty),qty_unit:'quote',side:'buy'}
  });
  requireValue([quote.qty,quote.notional,quote.fee].every(value=>typeof value==='string'),
    'Gateway did not return a complete stock estimate.');
  const expected=gatewayNumber(quote.qty);
  const notional=gatewayNumber(quote.notional);
  const fee=gatewayNumber(quote.fee,true);
  return {symbol:listing.symbol,network:chain.name,currency:chain.stable,
    quantity:decimal(expected),notional:decimal(notional),fee:decimal(fee),total:decimal(notional+fee)};
}
function localState() {
  const fallback=fileURLToPath(new URL('../.data/live.sqlite',import.meta.url));
  const path=process.env.FLECK_DB_PATH || fallback;
  requireValue(existsSync(path),'Start Fleck in the directory that holds your existing database.');
  const db=new DatabaseSync(path,{readOnly:true});
  try { return JSON.parse(db.prepare('SELECT snapshot FROM application WHERE id=1').get().snapshot); }
  finally { db.close(); }
}
async function inspectDelivery(gateway, state, boxId) {
  const box=boxId?state.boxes?.[boxId]:Object.values(state.boxes??{})
    .filter(row=>row.state==='opening').sort((a,b)=>b.time-a.time)[0];
  requireValue(box,'No matching box is opening. If delivery finished, use gateway:proof.');
  console.log(NETWORKS[box.chain].name+' box · '+box.state);
  for (const item of box.items) {
    const row=state.transactions[item.tx];
    console.log(item.listing.symbol+' · Fleck: '+(row?.status??item.status));
    if (item.problem) console.log(item.problem);
    if (item.requestId) console.log('True Markets request '+item.requestId);
    if (!uuid.test(row?.upstreamId || '')) {
      console.log('No Gateway transfer ID was saved for this item.');
      continue;
    }
    const user=state.accounts[row.owner]?.member?.id;
    requireValue(uuid.test(user || ''),'The saved transfer has no True Markets account.');
    try {
      const found=await gateway.customer('/transfers/'+row.upstreamId,user);
      requireValue(found.id===row.upstreamId,'Gateway returned a different transfer ID.');
      console.log('True Markets transfer '+row.upstreamId+' · '+found.status);
      const explorer=found.status==='completed'?receiptLink(row.chain,found):null;
      if (explorer) console.log(explorer);
    } catch (error) {
      console.log(error.message+(error.requestId?' · request '+error.requestId:''));
    }
  }
}
export function pickPair(state, wallet) {
  const settled=row=>row?.status==='complete' && row.listing?.assetClass==='stock' &&
    Number.isFinite(row.confirmed) && (!wallet || row.owner===wallet);
  const rows=Object.values(state.transactions).filter(settled).sort((a,b)=>b.confirmed-a.confirmed);
  const fundedOffers=new Map(Object.values(state.giftPlans??{}).filter(plan=>plan.status==='sealed' && plan.offer)
    .map(plan=>[plan.offer,plan]));
  const matches=(buy,gift)=>settled(buy) && buy.side==='buy' && buy.owner===gift.owner &&
    buy.chain===gift.chain && buy.listing.id===gift.listing.id && buy.confirmed<=gift.confirmed;
  let holdings;
  for (const gift of rows.filter(row=>row.side==='transfer' && row.purpose==='delivery')) {
    const box=state.boxes[gift.group];
    if (box?.kind!=='gift' || box.state!=='opened' || box.chain!==gift.chain ||
      !settlementAddress(gift.chain,gift.to,gift.chain==='solana'?box.receiving:box.owner) ||
      !box.items.some(item=>item.tx===gift.id && item.listing.id===gift.listing.id)) continue;
    const plan=fundedOffers.get(box.offer);
    if (plan) {
      const item=plan.items.find(line=>line.listing.id===gift.listing.id);
      const buy=state.transactions[item?.tx];
      if (matches(buy,gift) && buy.purpose==='gift-buy' && buy.group===plan.id && plan.owner===gift.owner) {
        return {source:'checkout',records:[buy,gift]};
      }
    } else if (!holdings) {
      const buy=rows.find(row=>matches(row,gift));
      if (buy) holdings={source:'holdings',records:[buy,gift]};
    }
  }
  if (holdings) return holdings;
  throw new Error('Finish a confirmed stock buy, then deliver a gift of that token through Fleck.');
}
async function organizationRow(gateway, session, member, record) {
  const type=record.side==='transfer'?'transfer':'order';
  requireValue(uuid.test(member) && uuid.test(record.upstreamId),'The Gateway transaction ID is missing.');
  const params=new URLSearchParams({user_id:member,type,status:'completed',limit:'50'});
  const path='/v1/gateway/organizations/'+session.org+'/transactions?';
  for (let page=0; page<6; page++) {
    const reply=await gateway.raw(path+params,{authorization:session.token});
    requireValue(Array.isArray(reply.data),'Gateway returned an unreadable activity feed.');
    const hit=reply.data.find(row=>row.type===type && row.status==='completed' &&
      row.user_id===member && row.id===record.upstreamId);
    if (hit) {
      requireValue(hit[type],'Gateway response is missing transaction details.');
      return hit;
    }
    if (!reply.pagination?.next_cursor) break;
    params.set('cursor',reply.pagination.next_cursor);
  }
  throw new Error('This receipt has yet to appear in the completed Gateway activity feed.');
}
async function onchain(chain, hash, fetchReceipt) {
  const solana=chain.family==='solana';
  const method=solana?'getTransaction':'eth_getTransactionReceipt';
  const params=solana?[hash,{encoding:'jsonParsed',commitment:'confirmed',maxSupportedTransactionVersion:0}]:[hash];
  const response=await fetchReceipt(chain.rpc,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
    signal:AbortSignal.timeout(15000)});
  requireValue(response.ok,chain.name+' RPC is unavailable.');
  const receipt=(await response.json()).result;
  if (solana) {
    requireValue(receipt?.meta?.err===null && receipt.transaction?.signatures?.[0]===hash,
      'No successful Solana receipt was found.');
    return receipt;
  }
  requireValue(receipt?.status==='0x1' && receipt.transactionHash?.toLowerCase()===hash.toLowerCase() &&
    /^0x[0-9a-f]+$/i.test(receipt.blockNumber),'No successful on-chain receipt was found.');
  return receipt;
}
function confirmGift(receipt, listing, recipient, quantity) {
  if (listing.chain==='solana') {
    const sum=rows=>rows.filter(row=>row.owner===recipient && row.mint===listing.address)
      .reduce((total,row)=>total+BigInt(row.uiTokenAmount.amount),0n);
    const credited=sum(receipt.meta.postTokenBalances??[])-sum(receipt.meta.preTokenBalances??[]);
    requireValue(credited>0n && credited===parseUnits(quantity,listing.decimals),
      'The recipient token amount does not match Gateway.');
    return;
  }
  requireValue(EVM_ADDRESS.test(listing.address) && EVM_ADDRESS.test(recipient),'Gift token or destination is missing.');
  const target='0x'+recipient.slice(2).toLowerCase().padStart(64,'0');
  const signature=id('Transfer(address,address,uint256)');
  const matching=receipt.logs.filter(log=>log.address?.toLowerCase()===listing.address.toLowerCase() &&
    log.topics?.[0]===signature && log.topics[2]?.toLowerCase()===target &&
    /^0x[0-9a-f]{64}$/i.test(log.data));
  const received=matching.reduce((sum, log)=>sum+BigInt(log.data),0n);
  requireValue(received>0n && received===parseUnits(quantity,listing.decimals),
    'The recipient token amount does not match Gateway.');
}
export async function verify(gateway, session, member, record, fetchReceipt=fetch) {
  const activity=await organizationRow(gateway,session,member,record);
  const transfer=record.side==='transfer';
  const remote=activity[transfer?'transfer':'order'];
  const remoteId=transfer?remote.id:remote.order_id;
  const quantity=transfer?remote.received:remote.executed_qty;
  const chain=NETWORKS[record.chain];
  requireValue(chain && (!remoteId || remoteId===record.upstreamId) &&
    (transfer?remote.chain===record.chain:(!remote.chain || remote.chain===record.chain)) &&
    remote.asset_id===record.listing.id && (!activity.asset_id || activity.asset_id===record.listing.id) &&
    remote.venue==='defi' && remote.status===(transfer?'completed':'complete') &&
    (transfer ? settlementAddress(record.chain,remote.to,record.to) : remote.side==='buy') &&
    typeof quantity==='string' && parseUnits(quantity,record.listing.decimals)>0n &&
    parseUnits(quantity,record.listing.decimals)===parseUnits(record.received,record.listing.decimals),
    'Fleck and Gateway report different transaction details.');
  const detailLink=receiptLink(record.chain,remote);
  const activityLink=receiptLink(record.chain,activity);
  const explorer=detailLink || activityLink;
  requireValue(explorer,'Gateway has yet to report a transaction hash.');
  requireValue(settlementAddress(record.chain,record.explorer,explorer) &&
    (!detailLink || !activityLink || settlementAddress(record.chain,detailLink,activityLink)),
  'Explorer receipt mismatch.');
  const hash=explorer.slice(explorer.lastIndexOf('/')+1);
  const receipt=await onchain(chain,hash,fetchReceipt);
  if (transfer) confirmGift(receipt,record.listing,record.to,quantity);
  return {action:transfer?'Gift delivered':'Stock purchased',chain:chain.name,
    symbol:record.listing.symbol,quantity,explorer};
}
function writePage(source, rows) {
  const e=escapeText;
  const description=source==='checkout'?'This stock purchase funded the delivered gift.':
    'The gift was sent from holdings. The page also shows an earlier purchase of the same token.';
  const cards=rows.map(row=>'<section class="panel"><h2>'+e(row.action)+'</h2><p>'+
    e(row.quantity)+' '+e(row.symbol)+' · '+e(row.chain)+'</p><a class="secondary" rel="noopener noreferrer" '+
    'target="_blank" href="'+e(row.explorer)+'">View transaction ↗</a></section>').join('');
  const page='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Fleck · Gateway receipts</title><link rel="stylesheet" href="/style.css">'+
    '<link rel="stylesheet" href="/fleck-press.css">'+
    '<main class="shell"><a href="/">Fleck home</a><div class="page-head"><h1>Gateway receipts</h1><p>'+e(description)+'</p>'+
    '<p class="small muted">Checked against True Markets activity and on-chain receipts on '+
    new Date().toISOString().slice(0,10)+' UTC.</p></div><div class="duo">'+cards+'</div></main></html>\n';
  const path=fileURLToPath(new URL('../public/gateway-proof.html',import.meta.url));
  const pending=path+'.pending-'+randomUUID();
  try {
    writeFileSync(pending,page,{flag:'wx'});
    renameSync(pending,path);
  } finally { rmSync(pending,{force:true}); }
}
async function run() {
  const [mode='check',...args]=process.argv.slice(2);
  requireValue(['check','quote','proof','delivery'].includes(mode),'Use check, quote, proof, or delivery.');
  if (mode==='quote')requireValue(args.length===3,'Use npm run gateway:quote -- <network> <ticker or listing ID> <amount>.');
  if (mode==='proof')requireValue(args.length<=1 && (!args[0] || EVM_ADDRESS.test(args[0])),'Enter a valid wallet address.');
  if (mode==='delivery')requireValue(args.length<=1 && (!args[0] || /^[a-f0-9]{40}$/.test(args[0])),'Enter a valid box ID.');
  const config=loadGatewayConfig();
  requireValue(config,'Run npm run gateway:setup to connect your True Markets organization.');
  const gateway=new Gateway(config);
  if (mode==='delivery') return inspectDelivery(gateway,localState(),args[0]);
  const session=await gateway.authorization();
  console.log('True Markets production organization key accepted.');
  if (mode==='check') return preflight(gateway);
  if (mode==='quote') {
    const quote=await quotePreview(gateway,session,args);
    console.log(quote.network+' · Estimated '+quote.quantity+' '+quote.symbol);
    console.log('Stock '+quote.notional+' + fee '+quote.fee+' = '+quote.total+' '+quote.currency);
    console.log('Estimate only. Review the fresh order quote and any delivery fee in Fleck.');
    return;
  }
  const state=localState();
  const {source,records}=pickPair(state,args[0]?.toLowerCase());
  const member=state.accounts[records[0].owner]?.member?.id;
  const rows=await Promise.all(records.map(record=>verify(gateway,session,member,record)));
  writePage(source,rows);
  for (const row of rows) console.log(row.action+' · '+row.quantity+' '+row.symbol+' · '+row.explorer);
  console.log('Created public/gateway-proof.html');
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  run().catch(error=>{ console.error(error.message); process.exitCode=1; });
}
