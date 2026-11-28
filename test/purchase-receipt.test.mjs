import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyPurchaseReceipt } from '../lib/receipt.mjs';
import { verifySaleCredit } from '../lib/sale-receipt.mjs';
import reviewApi from '../lib/review-api.mjs';
import { purchaseRecord as record } from '../public/purchase-record.js';
import { NETWORKS } from '../public/networks.js';

const topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const wallet=value=>'0x'+'0'.repeat(24)+value.repeat(40);
const movement=(address,from,to,units)=>({address,topics:[topic,wallet(from),wallet(to)],
  data:'0x'+units.toString(16).padStart(64,'0')});

test('receipt verification checks the payment sum and stock credit belong to the same wallet',async()=>{
  const status={status:'0x1',blockNumber:'0x'+record.block.toString(16),transactionHash:record.hash,
    logs:[movement(NETWORKS.base.stableAddress,'1','2',998000),movement(NETWORKS.base.stableAddress,'1','3',2000),
      movement(record.stockContract,'4','1',672147)]};
  const rpc=async(url,request)=>{
    assert.equal(url,NETWORKS.base.rpc);
    assert.deepEqual(JSON.parse(request.body).params,[record.hash]);
    return Response.json({result:status});
  };
  assert.deepEqual(await verifyPurchaseReceipt(rpc),{block:record.block,stockAmount:'0.00672147',paymentAmount:'1.00'});
  status.logs[2].topics[2]=wallet('5');
  await assert.rejects(()=>verifyPurchaseReceipt(rpc),/payment do not match/);
  status.status='0x0';
  await assert.rejects(()=>verifyPurchaseReceipt(rpc),/did not return the confirmed purchase receipt/);
});

test('public review requests cannot create a wallet session or place an order',async()=>{
  const read=await reviewApi.fetch(new Request('https://fleck.example/api/index?view=session'));
  const session=await read.json();
  assert.deepEqual([session.address,session.available,session.reviewOnly],[null,false,true]);
  const buy=await reviewApi.fetch(new Request('https://fleck.example/api/trades/execute',{method:'POST'}));
  assert.equal(buy.status,405);
  const funds=await reviewApi.fetch(new Request('https://fleck.example/api/wallet'));
  assert.equal(funds.status,404);
});

test('a Solana sell receipt sums only the trading wallet’s settlement mint',async()=>{
  const chain=NETWORKS.solana;
  const signature='5'+'S'.repeat(86);
  const owner='9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9wFLycWNV';
  const balance=(account,mint,amount)=>({owner:account,mint,uiTokenAmount:{amount,decimals:6}});
  const rpc=async(url,{body})=>{
    assert.equal(url,chain.rpc);
    assert.equal(JSON.parse(body).method,'getTransaction');
    return Response.json({result:{transaction:{signatures:[signature]},meta:{err:null,
      preTokenBalances:[balance(owner,chain.stableAddress,'1000000')],
      postTokenBalances:[balance(owner,chain.stableAddress,'2100000'),balance(owner,chain.stableAddress,'2800000'),
        balance('other',chain.stableAddress,'50000000'),balance(owner,'another token','90000000')]}}});
  };
  assert.deepEqual(await verifySaleCredit('solana',signature,owner,rpc),{amount:'3.9',symbol:'USDC'});
});
