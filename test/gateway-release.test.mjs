import assert from 'node:assert/strict';
import test from 'node:test';
import { id, toBeHex, zeroPadValue } from 'ethers';
import { Gateway } from '../lib/gateway.mjs';
import { quotePreview, verify } from '../scripts/gateway-release.mjs';
import { NETWORKS } from '../public/networks.js';

const listing={id:'45d7aa32-84f7-4fa1-ab3c-e5c1883e106e',chain:'base',symbol:'STOCK',
  address:'0x'+'1'.repeat(40),decimals:8,assetClass:'stock',tradeable:true,status:'active'};
const session={org:'a1893a5a-4323-4a61-994d-284a9eda3cbe',token:'fixture'};
const member='e3b0e2b2-cd30-42eb-838b-86d4dc754c72';
const upstreamId='6196b32a-d7d7-48cc-b044-cbf5f7cd54d1';
const hash='0x'+'a'.repeat(64);
const explorer=NETWORKS.base.explorer+'/tx/'+hash;

test('Gateway 503 retains the request reference for delivery support',async()=>{
  const gateway=new Gateway(null,async()=>Response.json({request_id:'fixture-503'}, {status:503}));
  await assert.rejects(()=>gateway.raw('/v1/gateway/transfers/'+upstreamId),error=>
    error.status===503 && error.upstream===503 && error.requestId==='fixture-503');
});

test('budget preview uses the Gateway quote endpoint and sums the quoted fee exactly',async()=>{
  const gateway={
    async catalog() { return {assets:[listing,{...listing,chain:'solana'}]}; },
    async eligible(asset) { assert.equal(asset,listing); },
    async raw(path,request) {
      assert.equal(path,'/v1/gateway/quotes');
      assert.deepEqual(request,{method:'POST',authorization:session.token,
        body:{asset_id:listing.id,qty:'1',qty_unit:'quote',side:'buy'}});
      return {qty:'0.00623',notional:'0.999999',fee:'0.002'};
    }
  };
  assert.deepEqual(await quotePreview(gateway,session,['base','stock','1']),{
    symbol:'STOCK',network:'Base',currency:'USDC',quantity:'0.00623',notional:'0.999999',fee:'0.002',total:'1.001999'
  });
});

test('purchase proof accepts the explorer link on the organization transaction',async()=>{
  const record={listing,chain:'base',side:'buy',received:'0.125',upstreamId,explorer};
  const order={order_id:upstreamId,asset_id:listing.id,venue:'defi',side:'buy',status:'complete',executed_qty:'0.125'};
  const gateway={
    async raw(path, request) {
      assert.equal(path.split('?')[0],'/v1/gateway/organizations/'+session.org+'/transactions');
      assert.deepEqual(request,{authorization:session.token});
      assert.equal(new URLSearchParams(path.split('?')[1]).get('user_id'),member);
      return {data:[{type:'order',id:upstreamId,user_id:member,status:'completed',explorer_url:explorer,order}]};
    }
  };
  const fetchReceipt=async(url,request)=>{
    assert.equal(url,NETWORKS.base.rpc);
    const rpc=JSON.parse(request.body);
    assert.equal(rpc.method,'eth_getTransactionReceipt');
    assert.deepEqual(rpc.params,[hash]);
    return Response.json({result:{status:'0x1',transactionHash:hash,blockNumber:'0xc'}});
  };
  assert.deepEqual(await verify(gateway,session,member,record,fetchReceipt),{
    action:'Stock purchased',chain:'Base',symbol:'STOCK',quantity:'0.125',explorer
  });
  order.tx_hash='0x'+'b'.repeat(64);
  await assert.rejects(()=>verify(gateway,session,member,record,fetchReceipt),/Explorer receipt mismatch/);
});

test('delivery proof checks the recipient credit against the on-chain token event',async()=>{
  const recipient='0x'+'2'.repeat(40);
  const record={listing,chain:'base',side:'transfer',received:'0.125',to:recipient,upstreamId,explorer};
  const transfer={id:upstreamId,asset_id:listing.id,venue:'defi',chain:'base',status:'completed',
    received:'0.125',to:recipient,tx_hash:hash};
  const gateway={raw:async()=>({data:[{type:'transfer',id:upstreamId,user_id:member,status:'completed',transfer}]})};
  const log={address:listing.address,topics:[id('Transfer(address,address,uint256)'),
    zeroPadValue('0x'+'3'.repeat(40),32),zeroPadValue(recipient,32)],data:toBeHex(12500000,32)};
  const fetchReceipt=async()=>Response.json({result:{status:'0x1',transactionHash:hash,blockNumber:'0xc',logs:[log]}});
  assert.equal((await verify(gateway,session,member,record,fetchReceipt)).action,'Gift delivered');
  log.data=toBeHex(8000000,32);
  await assert.rejects(()=>verify(gateway,session,member,record,fetchReceipt),/recipient token amount/);
});
