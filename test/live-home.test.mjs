import assert from 'node:assert/strict';
import test from 'node:test';
import {homeView} from '../public/home.js';
import {header, footer} from '../public/views.js';

test('the public home opens the gift composer and offers wallet connection', () => {
  const home = homeView({homeMode:'gift', giftDelivery:'link', chain:'base'});
  assert.match(home,/href="#gifts\/new"/);
  assert.match(header('home',null,null),/>Connect wallet</);
  assert.doesNotMatch(home + header('home',null,null) + footer(),/href="#receipt"/);
});
