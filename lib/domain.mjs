import { createHash, randomBytes } from 'node:crypto';
import { NETWORKS, EVM_ADDRESS, ZERO } from '../public/networks.js';

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(condition, message, status) {
  if (!condition) throw new AppError(message, status);
}
export const token = (size = 24) => randomBytes(size).toString('hex');
export const hash = input => createHash('sha256').update(input).digest('hex');
export const SCALE = 10n ** 18n;

export function network(value) {
  check(typeof value === 'string' && Object.hasOwn(NETWORKS,value), 'Choose Base, Robinhood Chain or Solana.');
  return value;
}
export function address(value) {
  check(typeof value === 'string' && EVM_ADDRESS.test(value) && value.toLowerCase() !== ZERO, 'Enter a valid wallet address.');
  return value.toLowerCase();
}
export function units(value, places = 18, label = 'amount', allowZero = false) {
  check(typeof value === 'number' || typeof value === 'string', 'Enter a valid ' + label + '.');
  const fraction = places ? '(?:\\.([0-9]{1,' + places + '}))?' : '';
  const match = new RegExp('^(0|[1-9][0-9]{0,12})' + fraction + '$').exec(String(value));
  check(match, 'Enter a valid ' + label + ' with up to ' + places + ' decimal places.');
  const exact = BigInt(match[1]) * 10n ** BigInt(places) + BigInt((match[2] || '').padEnd(places,'0') || '0');
  check(allowZero || exact > 0n, label + ' must be greater than zero.');
  return exact;
}
export function amount(value, tokenDecimals = 18, label = 'amount', allowZero = false) {
  return units(value, tokenDecimals, label, allowZero) * 10n ** BigInt(18-tokenDecimals);
}
export function decimal(value, places = 18) {
  const integer = BigInt(value);
  if (places === 0) return String(integer);
  const parts = integer.toString().padStart(places+1,'0');
  const rest = parts.slice(-places).replace(/0+$/,'');
  return parts.slice(0,-places) + (rest ? '.' + rest : '');
}
export function whole(value, min, max, label) {
  check(/^[0-9]+$/.test(String(value)), 'Enter a whole ' + label.toLowerCase() + '.');
  const number = Number(value);
  check(Number.isSafeInteger(number) && number >= min && number <= max, label + ' must be between ' + min + ' and ' + max + '.');
  return number;
}
export function field(value, label, max, optional = false) {
  check(typeof value === 'string' && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value), 'Enter a valid ' + label + '.');
  const result = value.trim();
  check((optional || result.length > 0) && result.length <= max, label + ' must fit within ' + max + ' characters.');
  return result;
}
export function datetime(value, fallback) {
  if (!value) return fallback;
  const result = Date.parse(value);
  check(Number.isFinite(result), 'Choose a valid date.');
  return result;
}
