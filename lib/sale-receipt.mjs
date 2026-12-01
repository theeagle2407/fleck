import { check, decimal } from './domain.mjs';
import { NETWORKS } from '../public/networks.js';

const transferTopic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word=/^0x[0-9a-f]{64}$/i;

function evmCredit(receipt,hash,token,address) {
  check(receipt?.status==='0x1' && receipt.transactionHash?.toLowerCase()===hash.toLowerCase() &&
    Array.isArray(receipt.logs),'No successful transaction receipt was found.',502);
  const account='0x'+address.slice(2).toLowerCase().padStart(64,'0');
  let net=0n;
  for (const log of receipt.logs) {
    if (log.address?.toLowerCase()!==token.address.toLowerCase() || log.topics?.length!==3 ||
      log.topics[0]!==transferTopic || !word.test(log.data) || !word.test(log.topics[1]) || !word.test(log.topics[2])) continue;
    const movement=BigInt(log.data);
    if (log.topics[2].toLowerCase()===account) net+=movement;
    if (log.topics[1].toLowerCase()===account) net-=movement;
  }
  return net;
}

function solanaCredit(receipt,hash,token,address) {
  check(receipt?.meta?.err===null && receipt.transaction?.signatures?.[0]===hash &&
    Array.isArray(receipt.meta.preTokenBalances) && Array.isArray(receipt.meta.postTokenBalances),
  'No successful transaction receipt was found.',502);
  const total=entries=>entries.filter(entry=>entry.owner===address && entry.mint===token.address)
    .reduce((sum,entry)=>{
      const value=entry.uiTokenAmount;
      check(typeof value?.amount==='string' && /^\d+$/.test(value.amount) && value.decimals===token.decimals,
        'The settlement token balance could not be verified.',502);
      return sum+BigInt(value.amount);
    },0n);
  return total(receipt.meta.postTokenBalances)-total(receipt.meta.preTokenBalances);
}

async function tokenChanges(chainKey,hash,token,addresses,fetchReceipt) {
  const chain=NETWORKS[chainKey];
  const solana=chain.family==='solana';
  const method=solana?'getTransaction':'eth_getTransactionReceipt';
  const params=solana?[hash,{encoding:'jsonParsed',commitment:'confirmed',maxSupportedTransactionVersion:0}]:[hash];
  const response=await fetchReceipt(chain.rpc,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(4500)});
  check(response.ok,'The transaction receipt endpoint is temporarily unavailable.',502);
  const {result}=await response.json();
  const credit=solana?solanaCredit:evmCredit;
  return addresses.map(address=>credit(result,hash,token,address));
}

export async function verifySaleCredit(chainKey,hash,address,fetchReceipt=fetch) {
  const chain=NETWORKS[chainKey];
  const token={address:chain.stableAddress,decimals:chain.decimals};
  const [credit]=await tokenChanges(chainKey,hash,token,[address],fetchReceipt);
  check(credit>0n,'No settlement token credit was found for this trading wallet.',502);
  return {amount:decimal(credit,chain.decimals),symbol:chain.stable};
}

export async function verifyTransferAmounts(chainKey,hash,token,sender,recipient,fetchReceipt=fetch) {
  const [senderChange,recipientChange]=await tokenChanges(chainKey,hash,token,[sender,recipient],fetchReceipt);
  check(senderChange<0n && recipientChange>0n,'The delivery receipt does not show both wallet movements.',502);
  return {debit:decimal(-senderChange,token.decimals),credit:decimal(recipientChange,token.decimals)};
}
