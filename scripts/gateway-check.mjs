import { Gateway, loadGatewayConfig } from '../lib/gateway.mjs';
const config = process.argv.includes('--auth') ? loadGatewayConfig() : null;
const gateway = new Gateway(config);
try {
  const { assets } = await gateway.catalog();
  console.log('Gateway catalog:', assets.length, 'supported spot listings');
  for (const chain of ['base', 'robinhood', 'solana']) {
    console.log(chain + ':', assets.filter(item => item.chain === chain && item.assetClass === 'stock').length, 'stock listings');
  }
  const sample = assets.find(row => row.chain === 'base' && row.symbol === 'NVDAC') ??
    assets.find(row => row.chain === 'base' && row.assetClass === 'stock');
  if (sample) {
    const point = await gateway.price(sample.id);
    console.log('Reference price for', point.symbol + ':', point.price, 'as of', new Date(point.time).toISOString());
  }
  if (process.argv.includes('--auth')) {
    await gateway.authorization();
    console.log('Organization key accepted.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
