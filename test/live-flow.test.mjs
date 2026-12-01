import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, ECDH, randomBytes, randomUUID, verify } from 'node:crypto';
import { Wallet } from 'ethers';
import { createApp } from '../server.mjs';
import { AppError, hash } from '../lib/domain.mjs';
import { NETWORKS } from '../public/networks.js';
import { pickPair } from '../scripts/gateway-release.mjs';

const stable = {
  id:'da2b8b9a-b557-4d84-8955-0d243cb22a1a', address:NETWORKS.base.stableAddress, chain:'base',
  symbol:'USDC', name:'USD Coin', assetClass:'crypto', decimals:6, tradeable:true, status:'active'
};
const stock = {
  id:'a141693b-10cf-4a58-a3b0-0536d9876e5d', address:'0x'+'1'.repeat(40), chain:'base',
  symbol:'STOCK', name:'Fixture Stock Token', assetClass:'stock', decimals:8, tradeable:true, status:'active'
};
const secondStock={
  ...stock,id:'b144603b-10cf-4a58-a3b0-0536d9876e5f',symbol:'SECOND',name:'Second Fixture Stock Token',
  address:'0x'+'2'.repeat(40)
};
const txHash = '0x'+'a'.repeat(64);

function settlementFixture(chain='base',cash=30,transferFee='0') {
  const fixtureStable={...stable,chain,address:NETWORKS[chain].stableAddress};
  const fixtureStock={...stock,chain,...(chain==='solana'?{address:'So11111111111111111111111111111111111111112'}:{})};
  const fixtureSecond={...secondStock,chain};
  const assets=[fixtureStable,fixtureStock,fixtureSecond];
  const assetById = id => assets.find(item=>item.id===id);
  const members = new Map();
  const requests = new Map();
  const executed = [];
  return {
    config:{vault:randomBytes(32)}, executed,
    catalog: async () => ({assets}),
    price: async () => ({price:'25',time:Date.now(),symbol:stock.symbol}),
    eligible: async () => {},
    async register(reference, signer) {
      const id=randomUUID();
      const wallets=[{family:'evm',address:Wallet.createRandom().address.toLowerCase()},
        {family:'solana',address:'9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'}];
      members.set(id,{reference,signer,wallets,available:{[stable.id]:cash,[stock.id]:0,[secondStock.id]:0}});
      return {id,wallets};
    },
    async customer(path,memberId,method='GET',body) {
      const member=members.get(memberId);
      assert.ok(member);
      if (path==='/balances') return {data:Object.entries(member.available).map(([asset,value])=>({
        venue:'defi', asset_id:asset, chain, symbol:assetById(asset).symbol,
        total:String(value), available:String(value)
      }))};
      const [,group,id,action]=path.split('/');
      const transfer=group==='transfers';
      if (!id) {
        assert.equal(method,'POST');
        const upstreamId=randomUUID();
        const row={...body,venue:'defi',chain,asset_id:body.asset_id,memberId};
        const payload=JSON.stringify({id:upstreamId,body});
        row.payloads=[{payload}];
        const status=transfer?'awaiting_signature':'initialized';
        row.status=status;
        requests.set(upstreamId,row);
        if (transfer) {
          row.fee=transferFee;
          return {id:upstreamId,...row};
        }
        assert.equal(body.venue,'defi');
        return {
          order_id:upstreamId,status,venue:'defi',payloads:row.payloads,route_reason:'best_price',
          quote:{qty:body.qty,qty_out:body.side==='buy'?'0.4':'5',base_asset:assetById(body.asset_id).symbol,
            quote_asset:stable.symbol,fee:'0.01',fee_asset:stable.symbol,issues:[]}
        };
      }
      const row=requests.get(id);
      assert.equal(row.memberId,memberId);
      if (action==='execute') {
        assert.equal(method,'POST');
        assert.equal(body.auth_type,'api_key');
        assert.equal(body.signatures.length,1);
        const stamp=JSON.parse(Buffer.from(body.signatures[0],'base64url'));
        assert.equal(stamp.publicKey,member.signer.publicKey);
        assert.equal(stamp.scheme,'SIGNATURE_SCHEME_TK_API_P256');
        const point=ECDH.convertKey(Buffer.from(stamp.publicKey,'hex'),'prime256v1',undefined,undefined,'uncompressed');
        const key=createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',x:point.subarray(1,33).toString('base64url'),
          y:point.subarray(33).toString('base64url')}});
        assert.ok(verify('sha256',Buffer.from(row.payloads[0].payload),key,Buffer.from(stamp.signature,'hex')));
        executed.push({id,group,memberId,row});
        if (transfer) {
          member.available[row.asset_id] -= Number(row.qty)+Number(row.fee);
          const recipient=[...members.values()].find(item=>item.wallets[0].address===row.to);
          if(recipient) recipient.available[row.asset_id] = Number((recipient.available[row.asset_id]+Number(row.qty)).toFixed(8));
          row.received = row.qty;
        } else if (row.side==='buy') {
          member.available[stable.id] -= Number(row.qty)+0.01;
          member.available[row.asset_id] += 0.4;
          row.executed_qty='0.4';
        } else {
          member.available[row.asset_id] -= Number(row.qty);
          member.available[stable.id] += 4.99;
          row.executed_qty=row.qty;
        }
        member.available[row.asset_id]=Number(member.available[row.asset_id].toFixed(8));
        member.available[stable.id]=Number(member.available[stable.id].toFixed(8));
        row.status=transfer?'completed':'complete';
        row.tx_hash=chain==='solana'?'5'+'S'.repeat(86):txHash;
        return {status:row.status};
      }
      return transfer?{id,...row}:{order_id:id,...row};
    }
  };
}

async function setup(t,gateway=settlementFixture(),fetchReceipt=async()=>new Response(null,{status:503})) {
  let time=Date.now();
  const {server,store}=createApp({dbPath:':memory:',gateway,now:()=>time,fetchReceipt});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const account = wallet => {
    let cookie='';
    const address=wallet.address.toLowerCase();
    return {
      wallet,address,
      async send(path,body,headers={}) {
        const reply=await fetch(origin+'/api'+path,{
          method:body===undefined?'GET':'POST',
          headers:{ ...(body===undefined?{}:{origin,'content-type':'application/json'}), ...(cookie?{cookie}:{}), ...headers },
          ...(body===undefined?{}:{body:JSON.stringify(body)})
        });
        const result=await reply.json();
        if(reply.headers.get('set-cookie')) cookie=reply.headers.get('set-cookie').split(';')[0];
        return {status:reply.status,body:result};
      },
      async call(path,body) {
        const result=await this.send(path,body);
        assert.equal(result.status,200,JSON.stringify(result.body));
        return result.body;
      },
      async challenge() { return this.call('/auth/challenge',{address,chain:8453}); },
      async login() {
        const challenge=await this.challenge();
        const result=await this.call('/auth/verify',{id:challenge.id,signature:await wallet.signMessage(challenge.message)});
        assert.equal(result.address,address);
      },
      async sign(path,draft) {
        return this.call(path,{id:draft.id,signature:await wallet.signMessage(draft.message)});
      }
    };
  };
  return {
    origin,store,gateway, now:()=>time,advance:delta=>{time+=delta;},
    alice:account(Wallet.createRandom()), bob:account(Wallet.createRandom()), carol:account(Wallet.createRandom())
  };
}

async function funded(actor) {
  await actor.login();
  await actor.call('/wallet/initialize',{});
}
async function buy(actor) {
  const quote=await actor.call('/trades/prepare',{
    requestId:randomUUID(),chain:'base',side:'buy',asset:stock.id,amount:'10',limit:'10.10'
  });
  const result=await actor.sign('/trades/execute',quote);
  assert.equal(result.trade.status,'complete');
  return result.trade;
}
async function publish(actor,fields) {
  const draft=await actor.call('/offers/draft',{
    chain:'base',kind:'gift',title:'A small share',note:'Happy birthday',count:'1',
    items:[{asset:stock.id,amount:'0.1',count:'1'}], ...fields
  });
  return actor.sign('/offers/publish',draft);
}
const serviceUnavailable=()=>Object.assign(new AppError('True Markets returned HTTP 503.',503),{
  upstream:503,requestId:'fixture-request-503'
});

test('real wallet signature creates the account and cannot be replayed', async t=>{
  const {alice,bob}=await setup(t,{config:null,catalog:async()=>({assets:[stock]})});
  const empty=await alice.call('/session');
  assert.equal(empty.address,null);
  assert.deepEqual(empty.offers,[]);
  assert.equal((await alice.send('/wallet')).status,401);
  assert.equal((await alice.send('/auth/challenge',{}, {origin:'https://example.org'})).status,403);
  const draft=await alice.challenge();
  const incorrect=await bob.wallet.signMessage(draft.message);
  assert.equal((await alice.send('/auth/verify',{id:draft.id,signature:incorrect})).status,401);
  const signature=await alice.wallet.signMessage(draft.message);
  assert.equal((await alice.call('/auth/verify',{id:draft.id,signature})).address,alice.address);
  assert.equal((await alice.send('/auth/verify',{id:draft.id,signature})).status,401);
  assert.equal((await alice.call('/session')).available,false);
  assert.equal((await alice.call('/wallet')).fundAddress,null);
  await alice.call('/auth/disconnect',{});
  assert.equal((await alice.call('/session')).address,null);
});

test('trades wait for the connected wallet signature and reconcile one signed submission',async t=>{
  const {alice,bob,gateway}=await setup(t);
  await funded(alice);
  await bob.login();
  const quote=await alice.call('/trades/prepare',{
    requestId:randomUUID(),chain:'base',side:'buy',asset:stock.id,amount:'10',limit:'11'
  });
  assert.equal(quote.debit,'10.01');
  assert.equal(quote.estimated,'0.4');
  assert.equal(quote.payloads,undefined);
  assert.equal((await bob.send('/trades/execute',{id:quote.id})).status,404);
  assert.equal((await alice.send('/trades/execute',{id:quote.id,signature:await bob.wallet.signMessage(quote.message)})).status,403);
  assert.equal(gateway.executed.length,0);
  const result=await alice.sign('/trades/execute',quote);
  assert.equal(result.trade.status,'complete');
  assert.equal(result.trade.explorer,'https://basescan.org/tx/'+txHash);
  await alice.sign('/trades/execute',quote);
  assert.equal(gateway.executed.length,1);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.4');
  const sell=await alice.call('/trades/prepare',{
    requestId:randomUUID(),chain:'base',side:'sell',asset:stock.id,amount:'0.2'
  });
  assert.equal((await alice.sign('/trades/execute',sell)).trade.received,'0.2');
  assert.equal(gateway.executed.length,2);
});

test('Swap checks fees against the spend limit and the funded balance before approval',async t=>{
  const gateway=settlementFixture('base',2);
  const request=gateway.customer.bind(gateway);
  gateway.customer=async(path,member,method,body)=>{
    const response=await request(path,member,method,body);
    if (path==='/orders' && body.side==='sell') response.quote.fee_asset=stock.symbol;
    return response;
  };
  const {alice}=await setup(t,gateway);
  await funded(alice);
  const prepare=(amount,fields={})=>alice.send('/trades/prepare',{
    requestId:randomUUID(),chain:'base',asset:stock.id,side:'buy',amount,...fields
  });
  const noRoomForFee=await prepare('2');
  assert.equal(noRoomForFee.status,409);
  assert.match(noRoomForFee.body.error,/needs 2\.01 USDC\. Available 2 USDC/);
  const cap=await prepare('1',{limit:'1'});
  assert.equal(cap.status,409);
  assert.match(cap.body.error,/1\.01 USDC, above your 1 USDC spend limit/);
  const largerCap=await prepare('1',{limit:'3'});
  assert.equal(largerCap.status,200);
  assert.equal(largerCap.body.debit,'1.01');
  const optional=await prepare('1');
  assert.equal(optional.status,200);
  assert.equal(optional.body.maximum,'2');
  assert.equal(optional.body.debit,'1.01');
  assert.equal(gateway.executed.length,0);
  await alice.sign('/trades/execute',optional.body);

  const sellEverything=await prepare('0.4',{side:'sell'});
  assert.equal(sellEverything.status,409);
  assert.match(sellEverything.body.error,/needs 0\.41 STOCK\. Available 0\.4 STOCK/);
  const sellWithFee=await prepare('0.39',{side:'sell'});
  assert.equal(sellWithFee.status,200);
  assert.equal(sellWithFee.body.debit,'0.4');
  assert.equal(gateway.executed.length,1);
  assert.deepEqual((await alice.call('/activity')).history.map(order=>order.id),[optional.body.id]);
});

test('status check resumes only the same approved order before its deadline',async t=>{
  const gateway=settlementFixture();
  const upstream=gateway.customer.bind(gateway);
  const submissions=[];
  let drop=true;
  gateway.customer=async(path,...params)=>{
    if(/^\/orders\/[^/]+\/execute$/.test(path)){
      submissions.push(path);
      if(drop){drop=false;throw serviceUnavailable();}
    }
    return upstream(path,...params);
  };
  const {alice,store,advance}=await setup(t,gateway);
  await funded(alice);
  const draft=await alice.call('/trades/prepare',{requestId:randomUUID(),chain:'base',side:'buy',
    asset:stock.id,amount:'1',limit:'2'});
  const submitted=await alice.sign('/trades/execute',draft);
  assert.equal(submitted.trade.status,'unknown');
  assert.equal(gateway.executed.length,0);
  assert.equal((await alice.call('/trades/refresh',{id:draft.id})).trade.status,'complete');
  assert.deepEqual(submissions,[submissions[0],submissions[0]]);
  assert.equal(store.snapshot().transactions[draft.id].payloads,undefined);
  assert.equal(gateway.executed.length,1);

  drop=true;
  const expiring=await alice.call('/trades/prepare',{requestId:randomUUID(),chain:'base',side:'buy',
    asset:stock.id,amount:'1',limit:'2'});
  assert.equal((await alice.sign('/trades/execute',expiring)).trade.status,'unknown');
  advance(51000);
  const expired=(await alice.call('/trades/refresh',{id:expiring.id})).trade;
  assert.equal(expired.status,'failed');
  assert.match(expired.problem,/never submitted/);
  assert.equal(store.snapshot().holds['tx:'+expiring.id],undefined);
  assert.equal(submissions.length,3);
  assert.equal(gateway.executed.length,1);
});

test('a late initialized lookup keeps a hold when Gateway already acknowledged submission',async t=>{
  const gateway=settlementFixture('base',2);
  const upstream=gateway.customer.bind(gateway);
  gateway.customer=(path,...args)=>path.startsWith('/orders/') && path.endsWith('/execute')?
    {status:'pending'}:upstream(path,...args);
  const {alice,store,advance}=await setup(t,gateway);
  await funded(alice);
  const quote=await alice.call('/trades/prepare',{requestId:randomUUID(),chain:'base',side:'buy',
    asset:stock.id,amount:'1',limit:'2'});
  assert.equal((await alice.sign('/trades/execute',quote)).trade.status,'unknown');
  advance(60000);
  const refreshed=(await alice.call('/trades/refresh',{id:quote.id})).trade;
  assert.deepEqual([refreshed.status,refreshed.remoteStatus],['unknown','initialized']);
  assert.equal(store.snapshot().holds['tx:'+quote.id].units,'1010000000000000000');
});

test('a sell records its net stablecoin credit after a receipt lookup succeeds',async t=>{
  const token=NETWORKS.base.stableAddress;
  const topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const addrWord=address=>'0x'+address.slice(2).padStart(64,'0');
  const contract='0x'+'1'.repeat(40);
  const move=(from,to,units)=>({address:token,topics:[topic,addrWord(from),addrWord(to)],
    data:'0x'+units.toString(16).padStart(64,'0')});
  let holder,visible=false;
  const provider=async(url,{body})=>{
    assert.equal(url,NETWORKS.base.rpc);
    assert.deepEqual(JSON.parse(body).params,[txHash]);
    if (!visible) return new Response(null,{status:503});
    return Response.json({result:{status:'0x1',transactionHash:txHash,
      logs:[move(contract,holder,5000000),move(holder,contract,10000),move(contract,contract,8000000)]}});
  };
  const gateway=settlementFixture();
  const customer=gateway.customer.bind(gateway);
  let balancesUnavailable=false;
  gateway.customer=(path,...args)=>{
    if (path==='/balances' && balancesUnavailable) throw serviceUnavailable();
    return customer(path,...args);
  };
  const {alice,bob}=await setup(t,gateway,provider);
  await funded(alice);
  holder=(await alice.call('/wallet')).fundAddress;
  await buy(alice);
  const quote=await alice.call('/trades/prepare',{requestId:randomUUID(),chain:'base',side:'sell',asset:stock.id,amount:'0.2'});
  const sale=(await alice.sign('/trades/execute',quote)).trade;
  assert.equal(sale.status,'complete');
  assert.equal(sale.proceeds,undefined);
  visible=true;
  const confirmed=(await alice.call('/trades/refresh',{id:sale.id})).trade;
  assert.deepEqual(confirmed.proceeds,{amount:'4.99',symbol:'USDC'});
  assert.equal(confirmed.received,'0.2');
  const history=(await alice.call('/wallet')).history.find(item=>item.id===sale.id);
  assert.deepEqual(history.proceeds,confirmed.proceeds);
  balancesUnavailable=true;
  assert.equal((await alice.send('/wallet')).status,503);
  assert.deepEqual((await alice.call('/activity')).history.find(item=>item.id===sale.id).proceeds,confirmed.proceeds);
  assert.equal((await bob.send('/activity')).status,401);
  await bob.login();
  assert.deepEqual((await bob.call('/activity')).history,[]);
});

test('addressed gift reserves held inventory and delivers to the recipient wallet once',async t=>{
  const {alice,bob,carol,gateway,store}=await setup(t);
  await funded(alice);
  await bob.login();
  await carol.login();
  assert.equal((await alice.send('/offers/draft',{chain:'base',kind:'gift',title:'Too early',count:'1',
    items:[{asset:stock.id,amount:'0.1'}]})).status,409);
  const purchase=await buy(alice);
  const gift=await publish(alice,{targets:[bob.address],theme:'coral'});
  assert.equal((await carol.send('/offer/'+gift.id)).status,404);
  assert.equal((await carol.send('/offers/claim',{id:gift.id})).status,403);
  const before=(await alice.call('/wallet')).balances.find(row=>row.id===stock.id);
  assert.deepEqual([before.available,before.balance],['0.3','0.4']);
  const claim=await bob.call('/offers/claim',{id:gift.id});
  const sealed=await bob.call('/box/'+claim.box);
  assert.equal(sealed.items,undefined);
  assert.equal(sealed.theme,'coral');
  const senderView=await alice.call('/offer/'+gift.id);
  assert.equal(senderView.tracking.boxes[0].recipient,bob.address);
  assert.equal((await bob.call('/offer/'+gift.id)).tracking,undefined);
  assert.equal((await bob.call('/offers/claim',{id:gift.id})).box,claim.box);
  const opened=await bob.call('/boxes/open',{id:claim.box});
  assert.equal(opened.state,'opened');
  assert.equal(opened.items[0].received,'0.1');
  assert.equal(gateway.executed.at(-1).row.to,bob.address);
  await bob.call('/boxes/open',{id:claim.box});
  assert.equal(gateway.executed.length,2);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.3');
  const evidence=pickPair(store.snapshot(),alice.address);
  assert.equal(evidence.source,'holdings');
  assert.equal(evidence.records[0].id,purchase.id);
});

test('an unavailable Gateway quote leaves the gift reserved and recoverable',async t=>{
  const gateway=settlementFixture();
  const upstream=gateway.customer.bind(gateway);
  let unavailable=true;
  gateway.customer=async(path,...args)=>{
    if (path==='/transfers' && unavailable) {
      unavailable=false;
      throw serviceUnavailable();
    }
    return upstream(path,...args);
  };
  const {alice,bob,store}=await setup(t,gateway);
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  const gift=await publish(alice);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const waiting=await bob.call('/boxes/open',{id:box});
  assert.equal(waiting.state,'opening');
  assert.equal(waiting.items[0].requestId,'fixture-request-503');
  assert.equal(store.snapshot().transactions[store.snapshot().boxes[box].items[0].tx].upstreamId,undefined);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.3');
  assert.equal((await bob.call('/boxes/open',{id:box})).state,'opened');
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);
});

test('delivery resumes the original unsigned transfer and its fee reservation after 503',async t=>{
  const gateway=settlementFixture('base',30,'0.005');
  const upstream=gateway.customer.bind(gateway);
  const submissions=[];
  let preparations=0;
  gateway.customer=async(path,...args)=>{
    if (path==='/transfers') preparations++;
    if (/^\/transfers\/[^/]+\/execute$/.test(path)) {
      submissions.push(path);
      if (submissions.length===1) throw serviceUnavailable();
    }
    return upstream(path,...args);
  };
  const {alice,bob,store,advance}=await setup(t,gateway);
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  const gift=await publish(alice);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const waiting=await bob.call('/boxes/open',{id:box});
  assert.equal(waiting.state,'opening');
  assert.equal(waiting.items[0].requestId,'fixture-request-503');
  const before=store.snapshot();
  const txId=before.boxes[box].items[0].tx;
  assert.equal(before.transactions[txId].remoteStatus,'awaiting_signature');
  assert.equal(before.transactions[txId].payloads,undefined);
  assert.equal(before.holds['tx:'+txId].units,'5000000000000000');
  advance(120000);
  const attempts=await Promise.all([bob.call('/boxes/open',{id:box}),bob.call('/boxes/open',{id:box})]);
  assert.ok(attempts.every(result=>result.state==='opened' && result.items[0].received==='0.1'));
  assert.deepEqual(submissions,Array(2).fill('/transfers/'+before.transactions[txId].upstreamId+'/execute'));
  assert.equal(preparations,1);
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);
  assert.equal(store.snapshot().holds['tx:'+txId],undefined);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.295');
});

test('a confirmed transfer is reconciled after the status lookup returns 503',async t=>{
  const gateway=settlementFixture();
  const upstream=gateway.customer.bind(gateway);
  let unavailableReads=2;
  gateway.customer=async(path,member,method,body)=>{
    if (method===undefined && /^\/transfers\/[^/]+$/.test(path) && unavailableReads>0) {
      unavailableReads--;
      throw serviceUnavailable();
    }
    return upstream(path,member,method,body);
  };
  const {alice,bob}=await setup(t,gateway);
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  const gift=await publish(alice);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const waiting=await bob.call('/boxes/open',{id:box});
  assert.equal(waiting.state,'opening');
  assert.equal(waiting.items[0].requestId,'fixture-request-503');
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);
  const opened=await bob.call('/boxes/open',{id:box});
  assert.equal(opened.state,'opened');
  assert.equal(opened.items[0].explorer,NETWORKS.base.explorer+'/tx/'+txHash);
  assert.equal(opened.items[0].requestId,null);
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);
});

test('delivery stops if the saved Gateway transfer changes its fee',async t=>{
  const gateway=settlementFixture();
  const upstream=gateway.customer.bind(gateway);
  let submissions=0;
  gateway.customer=async(path,...args)=>{
    if (/^\/transfers\/[^/]+\/execute$/.test(path)) {
      submissions++;
      throw serviceUnavailable();
    }
    const found=await upstream(path,...args);
    if (/^\/transfers\/[^/]+$/.test(path)) return {...found,fee:'0.002'};
    return found;
  };
  const {alice,bob}=await setup(t,gateway);
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  const gift=await publish(alice);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  assert.equal((await bob.call('/boxes/open',{id:box})).state,'opening');
  const result=await bob.call('/boxes/open',{id:box});
  assert.equal(result.state,'opening');
  assert.match(result.items[0].problem,/saved delivery quote has changed/);
  assert.equal(submissions,1);
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,0);
});

test('abandoned paid-box checkout releases inventory and confirmed payment unlocks a sealed box', async t=>{
  const {alice,bob,carol,advance,gateway}=await setup(t);
  await funded(alice);
  await funded(bob);
  await carol.login();
  await buy(alice);
  const offer=await publish(alice,{kind:'mystery',price:'1',items:[{asset:stock.id,amount:'0.1',count:'2'}]});
  const reservation=await bob.call('/offers/checkout',{offer:offer.id,count:'2'});
  assert.equal((await alice.call('/offer/'+offer.id)).left,0);
  advance(51000);
  assert.equal((await bob.send('/trades/execute',{id:reservation.review.id,
    signature:await bob.wallet.signMessage(reservation.review.message)})).status,409);
  await alice.call('/session');
  assert.equal((await alice.call('/offer/'+offer.id)).left,2);
  const checkout=await bob.call('/offers/checkout',{offer:offer.id,count:'1'});
  assert.equal((await bob.call('/session')).boxes.length,0);
  const receipt=await bob.sign('/trades/execute',checkout.review);
  assert.equal(receipt.trade.status,'complete');
  const [id]=receipt.purchase.boxes;
  const dealerAddress=(await alice.call('/wallet')).fundAddress;
  assert.equal(gateway.executed.at(-1).row.to,dealerAddress);
  const sealed=await bob.call('/box/'+id);
  assert.equal(sealed.commitment,checkout.commitment);
  const move=await bob.call('/boxes/prepare-send',{id,to:carol.address});
  assert.equal((await bob.sign('/boxes/send',move)).recipient,carol.address);
  assert.equal((await bob.send('/box/'+id)).status,404);
  const opened=await carol.call('/boxes/open',{id});
  const {proof}=opened;
  assert.equal(proof.commitment,hash(proof.seed+':'+proof.id+':'+JSON.stringify(proof.inventory)));
  assert.equal(gateway.executed.at(-1).row.to,carol.address);
});

test('raffle entries respect the close time and one winner receives reserved stock',async t=>{
  const {alice,bob,carol,advance,now}=await setup(t);
  await funded(alice);
  await bob.login();
  await carol.login();
  await buy(alice);
  const offer=await publish(alice,{
    kind:'campaign',method:'raffle',task:'none',end:new Date(now()+60000).toISOString()
  });
  assert.equal((await alice.send('/offers/draw',{id:offer.id})).status,409);
  assert.equal((await bob.call('/offers/claim',{id:offer.id})).entered,true);
  assert.equal((await carol.call('/offers/claim',{id:offer.id})).entered,true);
  advance(60001);
  const drawn=await alice.call('/offers/draw',{id:offer.id});
  assert.equal(drawn.draw.winners.length,1);
  assert.equal(drawn.commitment,hash(drawn.draw.seed+':'+offer.id));
  const winner=drawn.draw.winners.includes(bob.address)?bob:carol;
  const runner=winner===bob?carol:bob;
  assert.equal((await runner.send('/offers/claim',{id:offer.id})).status,409);
  const claim=await winner.call('/offers/claim',{id:offer.id});
  assert.equal((await winner.call('/boxes/open',{id:claim.box})).state,'opened');
});

test('releasing unassigned raffle rewards preserves the winner’s box and delivery allowance',async t=>{
  const {alice,bob,advance,now,gateway,store}=await setup(t,settlementFixture('base',30,'0.005'));
  await funded(alice);
  await bob.login();
  await buy(alice);
  const input={chain:'base',kind:'campaign',title:'Community raffle',count:'3',method:'raffle',
    end:new Date(now()+60000).toISOString(),items:[{asset:stock.id,amount:'0.1',feeReserve:'0.01'}]};
  const tooMuch=await alice.send('/offers/draft',{...input,items:[{...input.items[0],feeReserve:'0.04'}]});
  assert.equal(tooMuch.status,409);
  const approval=await alice.call('/offers/draft',input);
  assert.deepEqual(approval.campaign.rewards,[{
    symbol:'STOCK',name:stock.name,qty:'0.1',feeReserve:'0.01',reserved:'0.33'
  }]);
  assert.match(approval.message,/Reserve 0\.33 STOCK/);
  const offer=await alice.sign('/offers/publish',approval);
  const path='/offer/'+offer.id;
  assert.equal((await alice.call(path)).campaign.releasable,0);
  assert.equal((await bob.call(path)).campaign.releasable,undefined);
  assert.equal((await bob.call('/offers/claim',{id:offer.id})).entered,true);
  await bob.call('/offers/claim',{id:offer.id});
  assert.equal((await alice.call(path)).entrants,1);
  advance(60001);
  const draw=await bob.call('/offers/draw',{id:offer.id});
  assert.deepEqual(draw.draw.winners,[bob.address]);
  assert.equal((await alice.call(path)).campaign.releasable,2);
  await alice.call('/offers/release',{id:offer.id});
  const afterRelease=(await alice.call(path)).campaign;
  assert.equal(afterRelease.awaitingWinners,1);
  assert.equal(afterRelease.releasable,0);
  assert.equal(afterRelease.totals.released,2);
  const hold='offer:'+offer.id+':'+stock.id;
  assert.equal(store.snapshot().holds[hold].units,'110000000000000000');
  const {box}=await bob.call('/offers/claim',{id:offer.id});
  assert.equal((await alice.call(path)).campaign.totals.sealed,1);
  assert.equal((await bob.call('/boxes/open',{id:box})).items[0].received,'0.1');
  const final=(await alice.call(path)).campaign;
  assert.deepEqual(final.totals,{sealed:0,opening:0,opened:1,released:2});
  assert.equal(final.awaitingWinners,0);
  assert.equal(store.snapshot().holds[hold],undefined);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.295');
  assert.equal(gateway.executed.filter(order=>order.group==='transfers').length,1);
});

test('a campaign stock-buy requirement checks the asset class, chain, and campaign start',async t=>{
  const {alice,bob,advance,now,store}=await setup(t);
  await Promise.all([funded(alice),funded(bob)]);
  await buy(alice);
  const earlier=await buy(bob);
  advance(1000);
  const campaign=await publish(alice,{kind:'campaign',task:'buy'});
  const path='/offer/'+campaign.id;
  store.update(state=>{
    for(const change of [{listing:stable},{chain:'solana'}]) {
      const id=randomUUID();
      state.transactions[id]={...state.transactions[earlier.id],id,confirmed:now(),...change};
    }
  });
  assert.equal((await bob.call(path)).campaign.requirementMet,false);
  assert.equal((await bob.send('/offers/claim',{id:campaign.id})).status,409);
  await buy(bob);
  assert.equal((await bob.call(path)).campaign.requirementMet,true);
  const claimed=await bob.call('/offers/claim',{id:campaign.id});
  assert.equal((await bob.call('/offers/claim',{id:campaign.id})).box,claimed.box);
  assert.equal((await alice.call(path)).campaign.claimed,1);
});

test('gift checkout buys stock only after approval, reserves fills, and seals a claim link',async t=>{
  const {alice,bob,gateway,store,advance}=await setup(t);
  await alice.login();
  await bob.login();
  const input={requestId:randomUUID(),chain:'base',title:'A first stock',count:'3',
    items:[{asset:stock.id,amount:'1.25'}]};
  const plan=await alice.call('/gifts/checkout',input);
  assert.equal(plan.total,'3.75');
  assert.equal((await alice.call('/gifts/checkout',input)).id,plan.id);
  assert.equal((await bob.send('/gift-checkout/'+plan.id)).status,404);
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal(trade.debit,'3.76');
  assert.equal((await alice.call('/gifts/next',{id:plan.id})).trade.id,trade.id);
  assert.equal(gateway.executed.length,0);
  const filled=await alice.sign('/trades/execute',trade);
  assert.equal(filled.trade.status,'complete');
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0');
  const {draft}=await alice.call('/gifts/next',{id:plan.id});
  const gift=await alice.sign('/offers/publish',draft);
  assert.equal(gift.count,3);
  assert.equal((await alice.call('/gift-checkout/'+plan.id)).offer,gift.id);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.00000001');
  advance(1000);
  const separatePurchase=await buy(alice);
  assert.notEqual(separatePurchase.id,trade.id);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const opened=await bob.call('/boxes/open',{id:box});
  assert.equal(opened.state,'opened');
  assert.equal(opened.items[0].received,'0.13333333');
  assert.equal(gateway.executed.length,3);
  const evidence=pickPair(store.snapshot(),alice.address);
  assert.equal(evidence.source,'checkout');
  assert.equal(evidence.records[0].id,trade.id);
  assert.equal(evidence.records[1].group,box);
});

test('cancelled checkout releases bought stock and invalidates its seal approval',async t=>{
  const {alice,gateway}=await setup(t);
  await alice.login();
  const plan=await alice.call('/gifts/checkout',{
    requestId:randomUUID(),chain:'base',title:'A first stock',count:'1',items:[{asset:stock.id,amount:'1'}]
  });
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  await alice.sign('/trades/execute',trade);
  const {draft}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal((await alice.call('/gifts/cancel',{id:plan.id})).status,'cancelled');
  const late={id:draft.id,signature:await alice.wallet.signMessage(draft.message)};
  assert.equal((await alice.send('/offers/publish',late)).status,403);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.4');
  assert.equal(gateway.executed.length,1);
});

test('sender tracking separates stock purchases and delivery, and protects shared-link recipients',async t=>{
  const gateway=settlementFixture('base',2,'0.005');
  const upstream=gateway.customer.bind(gateway);
  let transferRequests=0;
  gateway.customer=(path,...args)=>{
    if (path.startsWith('/transfers') && ++transferRequests===1) throw serviceUnavailable();
    return upstream(path,...args);
  };
  const {alice,bob,carol}=await setup(t,gateway);
  await Promise.all([alice.login(),bob.login()]);
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'Three gifts',
    count:'3',items:[{asset:stock.id,amount:'0.5'}],maximum:'2'});
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  const bought=(await alice.sign('/trades/execute',trade)).trade;
  const {draft}=await alice.call('/gifts/next',{id:plan.id,deliveryFees:{[stock.id]:'0.005'}});
  const gift=await alice.sign('/offers/publish',draft);
  const path='/offer/'+gift.id;
  const first=await alice.call(path);
  assert.equal(first.left,3);
  assert.deepEqual(first.tracking.totals,{sealed:0,opening:0,opened:0,released:0});
  assert.deepEqual(first.tracking.purchases.map(({received,explorer})=>[received,explorer]),[[bought.received,bought.explorer]]);
  assert.equal((await carol.call(path)).tracking,undefined);

  const claimed=await bob.call('/offers/claim',{id:gift.id});
  assert.deepEqual((await alice.call(path)).tracking.totals,{sealed:1,opening:0,opened:0,released:0});
  const waiting=await bob.call('/boxes/open',{id:claimed.box});
  assert.equal(waiting.state,'opening');
  const pending=await alice.call(path);
  assert.deepEqual(pending.tracking.totals,{sealed:0,opening:1,opened:0,released:0});
  assert.equal(pending.tracking.boxes[0].items[0].requestId,'fixture-request-503');
  assert.equal(pending.tracking.boxes[0].recipient,undefined);
  assert.equal(pending.tracking.boxes[0].items[0].explorer,undefined);
  assert.equal(transferRequests,1);
  assert.equal(gateway.executed.length,1);

  const opened=await bob.call('/boxes/open',{id:claimed.box});
  const delivered=await alice.call(path);
  assert.deepEqual(delivered.tracking.totals,{sealed:0,opening:0,opened:1,released:0});
  assert.equal(delivered.tracking.boxes[0].items[0].received,opened.items[0].received);
  assert.equal(delivered.tracking.boxes[0].items[0].explorer,opened.items[0].explorer);
  assert.equal((await bob.call(path)).tracking,undefined);
  assert.equal((await carol.call(path)).tracking,undefined);
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);

  await carol.login();
  const second=await carol.call('/offers/claim',{id:gift.id});
  const nextWallet=Wallet.createRandom().address.toLowerCase();
  const assignment=await carol.call('/boxes/prepare-send',{id:second.box,to:nextWallet});
  await carol.sign('/boxes/send',assignment);
  const forwarded=await carol.call(path);
  assert.equal(forwarded.box,null);
  assert.equal(forwarded.forwarded,true);
  assert.equal(forwarded.tracking,undefined);
  await alice.call('/offers/release',{id:gift.id});
  const summary=(await alice.call('/session')).offers.find(row=>row.id===gift.id);
  assert.equal(summary.left,0);
  assert.deepEqual(summary.tracking.totals,{sealed:1,opening:0,opened:1,released:1});
  assert.equal(summary.tracking.boxes,undefined);
  const updated=await alice.call(path);
  assert.equal(updated.tracking.boxes[1].forwarded,true);
  assert.ok(!JSON.stringify(updated.tracking).includes(nextWallet));
  assert.ok(!JSON.stringify(updated.tracking).includes(carol.address));
});

test('Solana stock orders use Solana deposit address and gift delivery uses the specified Solana address',async t=>{
  const {alice,bob,gateway}=await setup(t,settlementFixture('solana'));
  await funded(alice);
  await bob.login();
  const wallet=await alice.call('/wallet');
  assert.equal(wallet.fundAddresses.solana,'9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
  assert.notEqual(wallet.fundAddress,wallet.fundAddresses.solana);
  assert.ok((await alice.call('/catalog')).assets.every(asset=>asset.chain==='solana'));
  const quote=await alice.call('/trades/prepare',{
    requestId:randomUUID(),chain:'solana',side:'buy',asset:stock.id,amount:'2',limit:'2.10'
  });
  const {trade}=await alice.sign('/trades/execute',quote);
  assert.equal(trade.status,'complete');
  assert.match(trade.explorer,/^https:\/\/solscan.io\/tx\//);
  const gift=await publish(alice,{chain:'solana'});
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  assert.equal((await bob.send('/boxes/open',{id:box,recipient:bob.address})).status,400);
  const recipient='JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
  const opened=await bob.call('/boxes/open',{id:box,recipient});
  assert.equal(opened.state,'opened');
  assert.equal(opened.receiving,recipient);
  assert.equal(gateway.executed[1].row.to,recipient);
});

test('a two-stock gift waits for both approved orders and delivers each reserved token',async t=>{
  const {alice,bob,gateway}=await setup(t);
  await alice.login();
  await bob.login();
  const plan=await alice.call('/gifts/checkout',{
    requestId:randomUUID(),chain:'base',title:'Two stocks',count:'1',
    items:[{asset:stock.id,amount:'1'},{asset:secondStock.id,amount:'2'}]
  });
  const {trade:first}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal(first.listing.id,stock.id);
  await alice.sign('/trades/execute',first);
  const {trade:second}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal(second.listing.id,secondStock.id);
  assert.equal(second.debit,'2.01');
  assert.equal(gateway.executed.length,1);
  await alice.sign('/trades/execute',second);
  const {draft}=await alice.call('/gifts/next',{id:plan.id});
  const gift=await alice.sign('/offers/publish',draft);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const opened=await bob.call('/boxes/open',{id:box});
  assert.deepEqual(opened.items.map(item=>item.listing.id),[stock.id,secondStock.id]);
  assert.ok(opened.items.every(item=>item.received==='0.4'&&item.status==='complete'));
  assert.equal(gateway.executed.length,4);
});

test('an unscheduled gift link stays open beyond seven days and an explicitly scheduled link closes',async t=>{
  const {alice,bob,now,advance}=await setup(t);
  await funded(alice);
  await buy(alice);
  const evergreen=await publish(alice,{});
  const scheduled=await publish(alice,{end:new Date(now()+3600000).toISOString()});
  const future=await publish(alice,{start:new Date(now()+7200000).toISOString()});
  assert.equal((await alice.call('/offer/'+future.id)).status,'scheduled');
  await alice.call('/offers/release',{id:future.id});
  const released=await alice.call('/offer/'+future.id);
  assert.equal(released.status,'closed');
  assert.equal(released.tracking.totals.released,1);
  assert.equal(evergreen.end,null);
  advance(8*86400000);
  await bob.login();
  assert.equal((await bob.call('/offer/'+evergreen.id)).status,'available');
  assert.equal((await bob.call('/offer/'+scheduled.id)).status,'closed');
  const claim=await bob.call('/offers/claim',{id:evergreen.id});
  assert.equal((await bob.call('/boxes/open',{id:claim.box})).state,'opened');
});

test('a reusable basket buys the weighted mix, pays its creator once, and seals a batch of 100',async t=>{
  const {alice,bob,carol,gateway,store}=await setup(t);
  await alice.login();
  await bob.login();
  await carol.login();
  const draft=await alice.call('/baskets/draft',{chain:'base',title:'Two stock basket',price:'0.12',theme:'moss',
    items:[{asset:stock.id,weight:'25'},{asset:secondStock.id,weight:'75'}]});
  const recipe=await alice.sign('/baskets/publish',draft);
  assert.equal((await alice.call('/wallet')).fundAddress,null);
  assert.deepEqual(recipe.items.map(item=>item.perBox),['0.03','0.09']);
  assert.equal((await bob.call('/basket/'+recipe.id)).sold,0);
  assert.equal((await bob.send('/baskets/checkout',{recipe:recipe.id,count:'101',requestId:randomUUID()})).status,400);
  const plan=await bob.call('/baskets/checkout',{recipe:recipe.id,count:'100',requestId:randomUUID()});
  assert.equal(plan.total,'12');
  assert.equal(plan.fee.amount,'0.12');
  assert.equal(gateway.executed.length,0);
  const first=await bob.call('/gifts/next',{id:plan.id});
  assert.equal(first.trade.input,'3');
  await bob.sign('/trades/execute',first.trade);
  const second=await bob.call('/gifts/next',{id:plan.id});
  assert.equal(second.trade.input,'9');
  await bob.sign('/trades/execute',second.trade);
  const payout=await bob.call('/gifts/next',{id:plan.id});
  assert.equal(payout.trade.purpose,'basket-fee');
  assert.equal(payout.trade.to,alice.address);
  assert.equal(payout.trade.input,'0.12');
  assert.equal((await bob.call('/gifts/next',{id:plan.id})).trade.id,payout.trade.id);
  const signedFee={id:payout.trade.id,signature:await bob.wallet.signMessage(payout.trade.message)};
  await bob.call('/trades/execute',signedFee);
  await bob.call('/trades/execute',signedFee);
  assert.equal(gateway.executed.length,3);
  assert.equal((await bob.send('/gifts/cancel',{id:plan.id})).status,409);
  const seal=await bob.call('/gifts/next',{id:plan.id});
  const sealed=await bob.sign('/offers/publish',seal.draft);
  assert.equal(new Set(sealed.boxes).size,100);
  assert.deepEqual((await bob.sign('/offers/publish',seal.draft)).boxes,sealed.boxes);
  assert.equal((await bob.call('/basket/'+recipe.id)).sold,100);
  assert.ok(!(await bob.call('/session')).offers.some(offer=>offer.id===sealed.id));
  assert.equal((await carol.send('/box/'+sealed.boxes[0])).status,404);
  const give=await bob.call('/boxes/prepare-send',{id:sealed.boxes[0],to:carol.address});
  await bob.sign('/boxes/send',give);
  const opened=await carol.call('/boxes/open',{id:sealed.boxes[0]});
  assert.equal(opened.state,'opened');
  assert.deepEqual(opened.items.map(item=>item.received),['0.004','0.004']);
  assert.equal(store.snapshot().boxes[sealed.boxes[1]].state,'sealed');
  const ownerPlan=await alice.call('/baskets/checkout',{recipe:recipe.id,count:'5',requestId:randomUUID()});
  assert.equal(ownerPlan.fee,undefined);
  assert.equal(ownerPlan.total,'0.6');
});

test('a rejected Gateway quote reports the reason without executing a purchase',async t=>{
  const gateway=settlementFixture();
  const original=gateway.customer;
  gateway.customer=async (path,...args)=>path==='/orders'?
    {order_id:'',quote:{issues:['Insufficient balance']}}:original(path,...args);
  const {alice}=await setup(t,gateway);
  await alice.login();
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'A gift',count:'1',
    items:[{asset:stock.id,amount:'0.1'}]});
  const denied=await alice.send('/gifts/next',{id:plan.id});
  assert.equal(denied.status,409);
  assert.match(denied.body.error,/True Markets reported insufficient balance/);
  assert.equal(gateway.executed.length,0);
  assert.equal((await alice.call('/gifts/cancel',{id:plan.id})).status,'cancelled');
});

test('all remaining stocks are checked before offering the first purchase for wallet approval',async t=>{
  const gateway=settlementFixture('base',2);
  const original=gateway.customer.bind(gateway);
  const checked=[];
  gateway.customer=async(path,member,method,body)=>{
    if(path==='/orders'){
      checked.push(body.asset_id);
      if(body.asset_id===secondStock.id) return {status:'initialized',venue:'defi',order_id:'',
        quote:{issues:['Trade size below minimum of $1.00']}};
    }
    return original(path,member,method,body);
  };
  const {alice,store}=await setup(t,gateway);
  await alice.login();
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'Two stocks',count:'1',maximum:'2',
    items:[{asset:stock.id,amount:'1.10'},{asset:secondStock.id,amount:'0.50'}]});
  const declined=await alice.send('/gifts/next',{id:plan.id});
  assert.equal(declined.status,409);
  assert.match(declined.body.error,/SECOND.*Trade size below minimum/);
  assert.deepEqual(checked,[secondStock.id]);
  assert.deepEqual(store.snapshot().transactions,{});
  assert.equal(gateway.executed.length,0);
});

test('editing the spend before payment invalidates its previous wallet approval',async t=>{
  const {alice,gateway}=await setup(t,settlementFixture('base',2));
  await alice.login();
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'A gift',count:'1',maximum:'2',
    items:[{asset:stock.id,amount:'1'}]});
  const {trade:older}=await alice.call('/gifts/next',{id:plan.id});
  const edited=await alice.call('/gifts/edit',{id:plan.id,maximum:'2',amounts:{[stock.id]:'1.5'}});
  assert.deepEqual([edited.id,edited.items[0].perBox,edited.total,edited.editable],[plan.id,'1.5','1.5',true]);
  assert.equal((await alice.sign('/trades/execute',older)).trade.status,'failed');
  assert.equal(gateway.executed.length,0);
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal(trade.debit,'1.51');
  await alice.sign('/trades/execute',trade);
  assert.equal((await alice.send('/gifts/edit',{id:plan.id,amounts:{[stock.id]:'1'}})).status,409);
  assert.equal(gateway.executed.length,1);
});

test('changing basket quantity updates its subtotal, creator payment and checkout limit together',async t=>{
  const {alice,bob,gateway}=await setup(t);
  await Promise.all([alice.login(),bob.login()]);
  const draft=await alice.call('/baskets/draft',{chain:'base',title:'Box mix',price:'2',
    items:[{asset:stock.id,weight:'50'},{asset:secondStock.id,weight:'50'}]});
  const recipe=await alice.sign('/baskets/publish',draft);
  const plan=await bob.call('/baskets/checkout',{recipe:recipe.id,count:'1',maximum:'2.1',requestId:randomUUID()});
  const {trade}=await bob.call('/gifts/next',{id:plan.id});
  assert.equal((await bob.send('/gifts/edit',{id:plan.id,count:'3',maximum:'6'})).status,409);
  assert.equal((await bob.call('/gift-checkout/'+plan.id)).count,1);
  const resized=await bob.call('/gifts/edit',{id:plan.id,count:'3',maximum:'6.1'});
  assert.deepEqual([resized.count,resized.total,resized.fee.amount,resized.maximum],[3,'6','0.06','6.1']);
  assert.deepEqual(resized.items.map(item=>item.spend),['3','3']);
  assert.equal((await bob.sign('/trades/execute',trade)).trade.status,'failed');
  assert.equal(gateway.executed.length,0);
});

test('a sender reviews the direct delivery quote and caps the stock spent opening',async t=>{
  const {alice,bob,gateway,store}=await setup(t,settlementFixture('base',2,'0.005'));
  await Promise.all([alice.login(),bob.login()]);
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'For you',
    targets:[bob.address],maximum:'2',items:[{asset:stock.id,amount:'1'}]});
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  await alice.sign('/trades/execute',trade);
  const denied=await alice.send('/gifts/next',{id:plan.id,deliveryFees:{[stock.id]:'0.002'}});
  assert.equal(denied.status,409);
  assert.match(denied.body.error,/0\.005 STOCK/);
  assert.deepEqual(denied.body.deliveryQuote,{asset:stock.id,amount:'0.005',symbol:'STOCK'});
  assert.equal(gateway.executed.length,1);
  const {draft}=await alice.call('/gifts/next',{id:plan.id,deliveryFees:{[stock.id]:'0.01'}});
  assert.deepEqual(draft.delivery,[{symbol:'STOCK',qty:'0.39',feeReserve:'0.01',quotedFee:'0.005'}]);
  assert.match(draft.message,/deliver 0\.39, use up to 0\.01/);
  const gift=await alice.sign('/offers/publish',draft);
  const box=(await bob.call('/offer/'+gift.id)).box;
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0');
  const opened=await bob.call('/boxes/open',{id:box});
  assert.equal(opened.items[0].received,'0.39');
  assert.equal(store.snapshot().holds['offer:'+gift.id+':'+stock.id],undefined);
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stock.id).available,'0.005');
  assert.equal(gateway.executed.length,2);
});

test('an above-budget fee leaves claimed stock and its own fee reserve intact',async t=>{
  const {alice,bob,gateway,store}=await setup(t,settlementFixture('base',30,'0.01'));
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  const gift=await publish(alice,{items:[{asset:stock.id,amount:'0.1',feeReserve:'0.005'}],count:'2'});
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  await alice.call('/offers/release',{id:gift.id});
  const waiting=await bob.call('/boxes/open',{id:box});
  assert.match(waiting.items[0].problem,/above this gift’s reserved amount/);
  assert.equal(waiting.state,'opening');
  assert.equal(store.snapshot().holds['offer:'+gift.id+':'+stock.id].units,'105000000000000000');
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,0);
});

test('a capped gift reconciles its fee-deducted receipt without submitting a second transfer',async t=>{
  const gateway=settlementFixture();
  const customer=gateway.customer.bind(gateway);
  gateway.customer=async (path,...args)=>{
    const result=await customer(path,...args);
    return /^\/transfers\/[^/]+$/.test(path) && result.status==='completed'
      ? {...result,received:'0.00276286'} : result;
  };
  const topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const word=address=>'0x'+address.slice(2).padStart(64,'0');
  let sender,recipient,fee=1489;
  const move=(to,units)=>({address:stock.address,topics:[topic,word(sender),word(to)],
    data:'0x'+units.toString(16).padStart(64,'0')});
  const rpc=async (url,{body})=>{
    assert.equal(url,NETWORKS.base.rpc);
    assert.deepEqual(JSON.parse(body).params,[txHash]);
    return Response.json({result:{status:'0x1',transactionHash:txHash,
      logs:[move(secondStock.address,fee),move(recipient,276286)]}});
  };
  const {alice,bob,store}=await setup(t,gateway,rpc);
  await Promise.all([funded(alice),bob.login()]);
  await buy(alice);
  sender=(await alice.call('/wallet')).fundAddress;
  recipient=bob.address;
  const gift=await publish(alice,{items:[{asset:stock.id,amount:'0.00277774',feeReserve:'0'}]});
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  const hold='offer:'+gift.id+':'+stock.id;
  const pending=await bob.call('/boxes/open',{id:box});
  assert.equal(pending.state,'opening');
  assert.match(pending.items[0].problem,/amount did not reconcile/);
  assert.equal(store.snapshot().holds[hold].units,'2777740000000000');
  const original=store.snapshot().boxes[box].items[0].tx;

  fee=1488;
  const delivered=await Promise.all([bob.call('/boxes/open',{id:box}),bob.call('/boxes/open',{id:box})]);
  for (const receipt of delivered) {
    assert.equal(receipt.state,'opened');
    assert.equal(receipt.items[0].received,'0.00276286');
    assert.equal(receipt.items[0].explorer,'https://basescan.org/tx/'+txHash);
  }
  assert.equal(store.snapshot().boxes[box].items[0].tx,original);
  assert.equal(store.snapshot().holds[hold],undefined);
  assert.equal(gateway.executed.filter(row=>row.group==='transfers').length,1);
  const [tracked]=(await alice.call('/offer/'+gift.id)).tracking.boxes;
  assert.equal(tracked.items[0].qty,'0.00277774');
  assert.equal(tracked.items[0].received,'0.00276286');
});

test('preflight reserves later quoted fees within both the funding and checkout limit',async t=>{
  const gateway=settlementFixture('base',2.01);
  const {alice}=await setup(t,gateway);
  await alice.login();
  const makePlan=maximum=>alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'Two stocks',count:'1',
    ...(maximum?{maximum}:{}),items:[{asset:stock.id,amount:'1'},{asset:secondStock.id,amount:'1'}]});
  const cap=await makePlan('2');
  const capped=await alice.send('/gifts/next',{id:cap.id});
  assert.equal(capped.status,409);
  assert.match(capped.body.error,/remaining checkout limit/);
  const balance=await makePlan();
  const rejected=await alice.send('/gifts/next',{id:balance.id});
  assert.equal(rejected.status,409);
  assert.match(rejected.body.error,/cover the quoted amount and fee/);
  assert.equal(gateway.executed.length,0);
});

test('a one-stock gift passes a 2 USDC budget and arrives sealed in the recipient wallet',async t=>{
  const {alice,bob,gateway}=await setup(t,settlementFixture('base',2));
  await alice.login();
  await bob.login();
  const plan=await alice.call('/gifts/checkout',{requestId:randomUUID(),chain:'base',title:'For you',targets:[bob.address],
    items:[{asset:stock.id,amount:'1'}],maximum:'2'});
  const {trade}=await alice.call('/gifts/next',{id:plan.id});
  assert.equal(trade.debit,'1.01');
  assert.equal(gateway.executed.length,0);
  await alice.sign('/trades/execute',trade);
  const {draft}=await alice.call('/gifts/next',{id:plan.id});
  const gift=await alice.sign('/offers/publish',draft);
  assert.equal(gift.direct,true);
  const [box]= (await bob.call('/session')).boxes;
  assert.equal(box.state,'sealed');
  assert.equal((await bob.call('/offer/'+gift.id)).box,box.id);
  assert.equal((await bob.call('/boxes/open',{id:box.id})).state,'opened');
  assert.equal((await alice.call('/gift-checkout/'+plan.id)).approvedDebit,'1.01');
  assert.equal((await alice.call('/wallet')).balances.find(row=>row.id===stable.id).available,'0.99');
});

test('basket checkout reserves later asset spends when rejecting a fee above the cap',async t=>{
  const {alice,gateway}=await setup(t,settlementFixture('base',2));
  await alice.login();
  const draft=await alice.call('/baskets/draft',{chain:'base',title:'Two assets',price:'2',
    items:[{asset:stock.id,weight:'50'},{asset:secondStock.id,weight:'50'}]});
  const recipe=await alice.sign('/baskets/publish',draft);
  const plan=await alice.call('/baskets/checkout',{recipe:recipe.id,count:'1',maximum:'2',requestId:randomUUID()});
  const quote=await alice.send('/gifts/next',{id:plan.id});
  assert.equal(quote.status,409);
  assert.match(quote.body.error,/batch needs at least 2\.01 USDC\. Checkout limit 2 USDC/);
  assert.equal(gateway.executed.length,0);
});

test('basket preflight budgets the creator transfer fee before approving a purchase',async t=>{
  const gateway=settlementFixture('base',2.08,'0.02');
  const customer=gateway.customer.bind(gateway);
  let transferUnavailable=false;
  gateway.customer=(path,member,method,body)=>{
    if (path==='/transfers' && method==='POST' && transferUnavailable) throw serviceUnavailable();
    return customer(path,member,method,body);
  };
  const {alice,bob}=await setup(t,gateway);
  await Promise.all([alice.login(),bob.login()]);
  const draft=await alice.call('/baskets/draft',{chain:'base',title:'Two stock basket',price:'2',
    items:[{asset:stock.id,weight:'50'},{asset:secondStock.id,weight:'50'}]});
  const recipe=await alice.sign('/baskets/publish',draft);
  const plan=await bob.call('/baskets/checkout',{recipe:recipe.id,count:'1',maximum:'2.05',requestId:randomUUID()});
  const overBudget=await bob.send('/gifts/next',{id:plan.id});
  assert.equal(overBudget.status,409);
  assert.match(overBudget.body.error,/Estimated batch total 2\.06 USDC exceeds your 2\.05 USDC checkout limit/);
  await bob.call('/gifts/edit',{id:plan.id,count:'1',maximum:'2.06'});
  transferUnavailable=true;
  const unavailable=await bob.send('/gifts/next',{id:plan.id});
  assert.equal(unavailable.status,503);
  assert.match(unavailable.body.error,/Creator payment quote/);
  assert.equal(gateway.executed.length,0);
  assert.equal((await bob.call('/wallet')).balances.find(row=>row.id===stable.id).available,'2.08');

  transferUnavailable=false;
  const first=(await bob.call('/gifts/next',{id:plan.id})).trade;
  assert.deepEqual(first.batch,{count:1,maximum:'2.06',estimate:'2.06'});
  await bob.sign('/trades/execute',first);
  const second=(await bob.call('/gifts/next',{id:plan.id})).trade;
  assert.equal(second.batch.estimate,'2.06');
  await bob.sign('/trades/execute',second);
  const creator=(await bob.call('/gifts/next',{id:plan.id})).trade;
  assert.equal(creator.debit,'0.04');
  assert.equal(creator.batch.estimate,'2.06');
  await bob.sign('/trades/execute',creator);
  const {draft:seal}=await bob.call('/gifts/next',{id:plan.id});
  const sealed=await bob.sign('/offers/publish',seal);
  assert.equal(sealed.boxes.length,1);
  assert.equal((await bob.call('/gift-checkout/'+plan.id)).approvedDebit,'2.06');
  assert.equal(gateway.executed.length,3);
  assert.equal((await bob.call('/wallet')).balances.find(row=>row.id===stable.id).available,'0.02');
});

test('wallet verification gates opted-in gifts and check-ins and controls leaderboard visibility',async t=>{
  const {alice,bob,carol}=await setup(t);
  await funded(alice);
  await bob.login();
  await carol.login();
  await buy(alice);
  const gift=await publish(alice,{requireVerified:true});
  assert.equal((await bob.send('/offers/claim',{id:gift.id})).status,403);
  assert.equal((await bob.send('/rewards/check-in',{})).status,403);
  const approval=await bob.call('/profile/draft',{listed:true});
  const wrong=await carol.wallet.signMessage(approval.message);
  assert.equal((await bob.send('/profile/verify',{id:approval.id,signature:wrong})).status,403);
  await bob.sign('/profile/verify',approval);
  assert.equal((await bob.call('/rewards/check-in',{})).profile.xp,5);
  assert.equal((await bob.call('/rewards/check-in',{})).profile.xp,5);
  const {box}=await bob.call('/offers/claim',{id:gift.id});
  await bob.call('/boxes/open',{id:box});
  assert.equal((await bob.call('/community')).profile.xp,15);
  const publicStats=await carol.call('/community');
  assert.equal(publicStats.board.length,1);
  assert.equal(publicStats.board[0].opened,1);
  assert.equal(publicStats.board[0].wallet.includes(bob.address),false);
  await bob.sign('/profile/verify',await bob.call('/profile/draft',{listed:false}));
  assert.equal((await carol.call('/community')).board.length,0);
});

test('partner campaign applies its wallet list and verification without changing its prize count',async t=>{
  const {alice,bob,carol}=await setup(t);
  await funded(alice);
  await bob.login();
  await carol.login();
  await buy(alice);
  const campaign=await publish(alice,{kind:'campaign',task:'verified',count:'2',targets:[bob.address]});
  assert.equal(campaign.count,2);
  assert.equal((await bob.call('/offer/'+campaign.id)).verificationNeeded,true);
  assert.equal((await bob.call('/offer/'+campaign.id)).campaign.requirementMet,false);
  assert.equal((await carol.send('/offers/claim',{id:campaign.id})).status,403);
  assert.equal((await bob.send('/offers/claim',{id:campaign.id})).status,409);
  await bob.sign('/profile/verify',await bob.call('/profile/draft',{listed:false}));
  assert.equal((await bob.call('/offer/'+campaign.id)).campaign.requirementMet,true);
  const {box}=await bob.call('/offers/claim',{id:campaign.id});
  assert.equal((await bob.call('/boxes/open',{id:box})).state,'opened');
});
