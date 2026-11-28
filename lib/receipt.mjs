import { check } from './domain.mjs';
import { purchaseRecord as record } from '../public/purchase-record.js';
import { NETWORKS } from '../public/networks.js';

const transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const addressTopic=/^0x0{24}[a-f0-9]{40}$/i;
const unitsPattern=/^0x[a-f0-9]{64}$/i;
const paymentContract=NETWORKS.base.stableAddress.toLowerCase();

export async function verifyPurchaseReceipt(fetchReceipt=fetch) {
  const reply=await fetchReceipt(NETWORKS.base.rpc, {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_getTransactionReceipt',params:[record.hash]}),
    signal:AbortSignal.timeout(9000)
  });
  check(reply.ok,'The Base receipt endpoint is temporarily unavailable.',502);
  const {result}=await reply.json();
  check(result?.status==='0x1' && result.transactionHash?.toLowerCase()===record.hash &&
    Number(result.blockNumber)===record.block && Array.isArray(result.logs),
  'Base did not return the confirmed purchase receipt.',502);

  const transfers=result.logs.filter(log=>log.topics?.[0]===transfer && unitsPattern.test(log.data) &&
    addressTopic.test(log.topics[1]) && addressTopic.test(log.topics[2]));
  const paymentByWallet=new Map();
  for(const log of transfers) {
    if(log.address?.toLowerCase()!==paymentContract) continue;
    const wallet=log.topics[1].toLowerCase();
    paymentByWallet.set(wallet,(paymentByWallet.get(wallet)??0n)+BigInt(log.data));
  }
  const credit=transfers.some(log=>log.address?.toLowerCase()===record.stockContract &&
    BigInt(log.data)===BigInt(record.stockUnits) &&
    paymentByWallet.get(log.topics[2].toLowerCase())===BigInt(record.paymentUnits));
  check(credit,'The token credit and payment do not match the recorded purchase.',502);
  return {block:record.block,stockAmount:record.stockAmount,paymentAmount:record.paymentAmount};
}
