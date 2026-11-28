export const NETWORKS = {
  base: {
    name: 'Base', id: 8453, hex: '0x2105', rpc: 'https://mainnet.base.org',
    explorer: 'https://basescan.org', stable: 'USDC', decimals: 6,
    stableAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', color: '#3060dc'
  },
  robinhood: {
    name: 'Robinhood Chain', id: 4663, hex: '0x1237', rpc: 'https://rpc.mainnet.chain.robinhood.com',
    explorer: 'https://robinhoodchain.blockscout.com', stable: 'USDG', decimals: 6,
    stableAddress: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', color: '#558135'
  },
  solana: {
    name: 'Solana', family:'solana', rpc:'https://api.mainnet-beta.solana.com',
    explorer:'https://solscan.io', stable:'USDC', decimals:6,
    stableAddress:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', color:'#7653a6'
  }
};

export const ZERO = '0x0000000000000000000000000000000000000000';
export const EXPLORER_HASH = /^0x[0-9a-f]{64}$/i;
export const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
export const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;

export function fundingAddress(account, chain) {
  return account?.fundAddresses?.[chain] ?? (chain==='solana'?null:account?.fundAddress) ?? null;
}

export function settlementAddress(chain, first, second) {
  return typeof first==='string' && typeof second==='string' &&
    (chain==='solana' ? first===second : first.toLowerCase()===second.toLowerCase());
}
