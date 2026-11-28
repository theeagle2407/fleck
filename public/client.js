export async function api(path, body) {
  const response = await fetch('/api' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Fleck could not complete this request.');
    error.status = response.status;
    if (result.deliveryQuote) error.deliveryQuote=result.deliveryQuote;
    throw error;
  }
  return result;
}

export function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  }[char]));
}

export function shortAddress(address) {
  return address ? address.slice(0,6) + '…' + address.slice(-4) : '';
}

export function humanError(error) {
  if (error?.code === 4001 || error?.code === 'ACTION_REJECTED') return 'You cancelled the wallet request.';
  if (error?.code === -32002) return 'Finish the request already open in your wallet.';
  if (error?.code === 4100) return 'Allow this site to access your wallet, then try again.';
  if (error?.code === 4900 || error?.code === 4901) return 'Your wallet is offline or unavailable on this network.';
  return error?.message || 'This action could not be completed.';
}

export function formatUnits(amount, decimals) {
  const digits = BigInt(amount).toString().padStart(decimals+1,'0');
  if (decimals === 0) return digits;
  const fraction = digits.slice(-decimals).replace(/0+$/,'');
  return digits.slice(0,-decimals) + (fraction ? '.'+fraction : '');
}

export function parseUnits(value, decimals, allowZero=false) {
  if (!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,18})?$/.test(value)) throw new Error('Enter a valid amount.');
  const [whole,fraction=''] = value.split('.');
  if (fraction.length > decimals) throw new Error('Use up to '+decimals+' decimal places.');
  const raw = BigInt(whole + fraction.padEnd(decimals,'0'));
  if (!allowZero && raw===0n) throw new Error('Enter an amount greater than zero.');
  return raw;
}
