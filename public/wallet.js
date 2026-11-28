import { NETWORKS, EVM_ADDRESS, EXPLORER_HASH, ZERO } from './networks.js';
import { api, formatUnits, parseUnits } from './client.js';

const injected = new Map();
const walletKey = 'unseal.browserWallet';
const validAccount = value => typeof value === 'string' && EVM_ADDRESS.test(value) && value.toLowerCase()!==ZERO;
const firstAccount = rows => Array.isArray(rows) && validAccount(rows[0]) ? rows[0].toLowerCase() : null;

window.addEventListener('eip6963:announceProvider', event => {
  const { info, provider } = event.detail ?? {};
  if (!info || typeof info.name !== 'string' || typeof info.rdns !== 'string' ||
      typeof info.uuid !== 'string' || typeof provider?.request !== 'function') return;
  if ([...injected.values()].some(item => item.provider === provider)) return;
  const id = info.rdns + ':' + info.uuid;
  injected.set(id,{ id, name:info.name.slice(0,45), rdns:info.rdns, provider });
});

function legacyOptions() {
  const source = window.ethereum;
  if (!source) return [];
  return (Array.isArray(source.providers) ? source.providers : [source]).filter(item => typeof item?.request === 'function')
    .map((provider, index) => {
      const [name,rdns] = provider.isRabby ? ['Rabby','io.rabby'] :
        provider.isCoinbaseWallet ? ['Coinbase Wallet','com.coinbase.wallet'] :
        provider.isBraveWallet ? ['Brave Wallet','com.brave.wallet'] :
        provider.isMetaMask ? ['MetaMask','io.metamask'] : ['Browser wallet','injected'];
      return { id:'injected:'+index, rdns, name, provider };
    });
}
export async function walletOptions() {
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  await new Promise(resolve => setTimeout(resolve,120));
  const discovered = [...injected.values()];
  return [...discovered, ...legacyOptions().filter(fallback =>
    !discovered.some(item => item.provider === fallback.provider || item.rdns === fallback.rdns))];
}
function preferredRdns() {
  try { return localStorage.getItem(walletKey); } catch { return null; }
}
function setPreferred(option) {
  try {
    if (option) localStorage.setItem(walletKey,option.rdns);
    else localStorage.removeItem(walletKey);
  } catch {}
}
const hexText = message => '0x'+Array.from(new TextEncoder().encode(message), byte => byte.toString(16).padStart(2,'0')).join('');
const addressWord = account => account.toLowerCase().slice(2).padStart(64,'0');

export class BrowserWallet {
  constructor(onChange) {
    this.onChange = onChange;
    this.option = null;
    this.owner = null;
    this.chain = null;
    this.switching = false;
    this.accountChange = rows => {
      const next = firstAccount(rows);
      if (next !== this.owner) void this.onChange('accounts');
    };
    this.chainChange = value => {
      this.chain = Number(value);
      if (!this.switching) void this.onChange('chain');
    };
    this.walletDisconnect = () => { void this.onChange('accounts'); };
  }
  attach(option, owner) {
    this.detach();
    this.option = option;
    this.owner = owner;
    setPreferred(option);
    const provider = option.provider;
    provider.on?.('accountsChanged',this.accountChange);
    provider.on?.('chainChanged',this.chainChange);
    provider.on?.('disconnect',this.walletDisconnect);
  }
  detach() {
    const provider = this.option?.provider;
    provider?.removeListener?.('accountsChanged',this.accountChange);
    provider?.removeListener?.('chainChanged',this.chainChange);
    provider?.removeListener?.('disconnect',this.walletDisconnect);
    this.option = null;
    this.owner = null;
    this.chain = null;
  }
  async logout() {
    this.detach();
    setPreferred(null);
    await api('/auth/disconnect',{});
  }
  async restore(owner) {
    if (!owner) return false;
    const preferred = preferredRdns();
    const choices = await walletOptions();
    choices.sort((a,b) => Number(b.rdns===preferred)-Number(a.rdns===preferred));
    for (const option of choices) {
      try {
        if (firstAccount(await option.provider.request({method:'eth_accounts'})) !== owner) continue;
        const chain = Number(await option.provider.request({method:'eth_chainId'}));
        this.attach(option,owner);
        this.chain = chain;
        return true;
      } catch {}
    }
    await api('/auth/disconnect',{});
    return false;
  }
  async setNetwork(provider, key) {
    const chain = NETWORKS[key];
    if (!chain?.id) throw new Error('Choose an Ethereum network.');
    const before = Number(await provider.request({method:'eth_chainId'}));
    if (before === chain.id) return before;
    this.switching = true;
    try {
      try {
        await provider.request({method:'wallet_switchEthereumChain', params:[{chainId:chain.hex}]});
      } catch (error) {
        if ((error?.data?.originalError?.code ?? error.code) !== 4902) throw error;
        await provider.request({method:'wallet_addEthereumChain',params:[{
          chainId:chain.hex, chainName:chain.name, nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},
          rpcUrls:[chain.rpc], blockExplorerUrls:[chain.explorer]
        }]});
        if (Number(await provider.request({method:'eth_chainId'})) !== chain.id) {
          await provider.request({method:'wallet_switchEthereumChain',params:[{chainId:chain.hex}]});
        }
      }
      const after = Number(await provider.request({method:'eth_chainId'}));
      if (after !== chain.id) throw new Error('Switch your wallet to ' + chain.name + ' and try again.');
      return after;
    } finally {
      this.switching = false;
    }
  }
  async connect(option, target) {
    const { provider } = option;
    const owner = firstAccount(await provider.request({method:'eth_requestAccounts'}));
    if (!owner) throw new Error('Your wallet did not share an Ethereum account.');
    const current = Number(await provider.request({method:'eth_chainId'}));
    const usable = Object.values(NETWORKS).some(chain => chain.id===current);
    const evmTarget = target==='solana'?null:target;
    const chain = evmTarget || !usable ? await this.setNetwork(provider,evmTarget || 'base') : current;
    const challenge = await api('/auth/challenge',{ address:owner, chain });
    const signature = await provider.request({method:'personal_sign',params:[hexText(challenge.message),owner]});
    if (firstAccount(await provider.request({method:'eth_accounts'})) !== owner) {
      throw new Error('The selected wallet account changed. Connect it again.');
    }
    const result = await api('/auth/verify',{ id:challenge.id, signature });
    this.attach(option,result.address);
    this.chain = chain;
    return result.address;
  }
  async sameAccount() {
    const provider = this.option?.provider;
    const owner = this.owner;
    if (!provider || !owner) throw new Error('Connect a wallet to continue.');
    if (firstAccount(await provider.request({method:'eth_accounts'})) !== owner || this.owner !== owner) {
      throw new Error('Your wallet account changed. Connect it again.');
    }
    return { provider, owner };
  }
  async sign(message, key) {
    const { provider, owner } = await this.sameAccount();
    if (key && NETWORKS[key]?.id) this.chain = await this.setNetwork(provider,key);
    const signature = await provider.request({method:'personal_sign',params:[hexText(message),owner]});
    await this.sameAccount();
    if (this.owner !== owner) throw new Error('Your wallet account changed during approval.');
    return signature;
  }
  async readBalances(key) {
    if (key==='solana') return null;
    const { provider, owner } = await this.sameAccount();
    const chain = NETWORKS[key];
    if (Number(await provider.request({method:'eth_chainId'})) !== chain.id) return null;
    const [eth,stable] = await Promise.allSettled([
      provider.request({method:'eth_getBalance',params:[owner,'latest']}),
      provider.request({method:'eth_call', params:[{to:chain.stableAddress,data:'0x70a08231'+addressWord(owner)},'latest']})
    ]);
    if (this.owner !== owner) return null;
    const amount = (result, decimals) => result.status==='fulfilled' && /^0x[0-9a-f]+$/i.test(result.value) ?
      formatUnits(result.value,decimals) : null;
    return {eth:amount(eth,18),stable:amount(stable,chain.decimals)};
  }
  async fund(key, token, recipient, value) {
    if (key==='solana') throw new Error('Send Solana funds from a Solana wallet or exchange.');
    const { provider, owner } = await this.sameAccount();
    if (!validAccount(recipient) || !validAccount(token.address)) throw new Error('Funding details are unavailable.');
    if (recipient.toLowerCase() === owner) throw new Error('Choose a distinct trading wallet.');
    this.chain = await this.setNetwork(provider,key);
    const request = (data) => provider.request({method:'eth_call',params:[{to:token.address,data},'latest']});
    const [precision, balance] = await Promise.all([request('0x313ce567'),request('0x70a08231'+addressWord(owner))]);
    if (!/^0x[0-9a-f]+$/i.test(precision) || !/^0x[0-9a-f]+$/i.test(balance) || Number(precision)!==token.decimals) {
      throw new Error('Your wallet could not verify this token.');
    }
    const amount = parseUnits(value,token.decimals);
    if (amount > BigInt(balance)) throw new Error('Your connected wallet does not hold that amount.');
    await this.sameAccount();
    if (this.owner !== owner || Number(await provider.request({method:'eth_chainId'})) !== NETWORKS[key].id) {
      throw new Error('Your wallet account or network changed.');
    }
    const tx = await provider.request({method:'eth_sendTransaction', params:[{
      from:owner, to:token.address, value:'0x0',
      data:'0xa9059cbb'+addressWord(recipient)+amount.toString(16).padStart(64,'0')
    }]});
    if (!EXPLORER_HASH.test(tx)) throw new Error('Your wallet could not confirm a transaction hash.');
    return NETWORKS[key].explorer+'/tx/'+tx;
  }
}
