import { check, token } from './domain.mjs';
import { authorizationText, matchesSignature } from './wallets.mjs';
import { shortAddress } from '../public/client.js';

const points={checkin:5,trade:20,open:10};
const utcDay=time=>new Date(time).toISOString().slice(0,10);

function progress(state,owner,opened,today) {
  if (!owner) return null;
  const profile=state.walletProfiles?.[owner];
  const checkins=profile?.checkins??[];
  const trades=Object.values(state.transactions).filter(row=>row.owner===owner && row.status==='complete' &&
    ['buy','sell'].includes(row.side) && Number.isFinite(row.confirmed));
  const traded=new Set(trades.map(row=>utcDay(row.confirmed)));
  const delivered=new Set(opened.filter(row=>row.owner===owner && Number.isFinite(row.delivered))
    .map(row=>utcDay(row.delivered)));
  return {verifiedAt:profile?.verifiedAt??null,listed:Boolean(profile?.listed),
    xp:checkins.length*points.checkin+traded.size*points.trade+delivered.size*points.open,
    today:{checkin:checkins.includes(today),trade:traded.has(today),open:delivered.has(today)}};
}

export class Community {
  constructor(store,now) {
    this.store=store;
    this.now=now;
  }

  read(owner) {
    const state=this.store.snapshot();
    const boxes=Object.values(state.boxes);
    const opened=boxes.filter(box=>box.state==='opened');
    const scores=new Map();
    for (const box of opened) {
      const profile=state.walletProfiles?.[box.owner];
      if (!profile?.verifiedAt || !profile.listed) continue;
      if (!scores.has(box.owner)) scores.set(box.owner,{wallet:shortAddress(box.owner),opened:0,mystery:0,others:0,you:box.owner===owner});
      const score=scores.get(box.owner);
      score.opened++;
      score[box.kind==='mystery'?'mystery':'others']++;
    }
    const board=[...scores.values()].sort((a,b)=>b.opened-a.opened || a.wallet.localeCompare(b.wallet)).slice(0,100);
    const today=utcDay(this.now());
    return {totals:{boxes:boxes.length,opened:opened.length,collectors:new Set(opened.map(box=>box.owner)).size},
      board,today,points,profile:progress(state,owner,opened,today)};
  }

  draft(owner,body,origin) {
    check(typeof body.listed==='boolean','Choose your leaderboard preference.');
    const id=token(20);
    const expires=this.now()+5*60000;
    const message=authorizationText(origin,owner,'Verify this wallet on Fleck',[
      'Verify control of this address.',
      body.listed?'Show my shortened address and opening totals on the Fleck leaderboard.':'Keep my wallet off the Fleck leaderboard.'
    ],id,expires);
    this.store.update(state=>{
      state.profileRequests??={};
      for (const [wallet,request] of Object.entries(state.profileRequests)) {
        if (request.expires<=this.now()) delete state.profileRequests[wallet];
      }
      state.profileRequests[owner]={id,expires,message,listed:body.listed};
    });
    return {id,expires,message};
  }

  verify(owner,id,signature) {
    return this.store.update(state=>{
      const request=state.profileRequests?.[owner];
      check(request?.id===id && request.expires>this.now() && matchesSignature(owner,request.message,signature),
        'Approve this verification in the connected wallet.',403);
      state.walletProfiles??={};
      const profile=state.walletProfiles[owner]??={verifiedAt:this.now(),checkins:[]};
      profile.listed=request.listed;
      delete state.profileRequests[owner];
      return {verifiedAt:profile.verifiedAt,listed:profile.listed};
    });
  }

  checkIn(owner) {
    const today=utcDay(this.now());
    this.store.update(state=>{
      const profile=state.walletProfiles?.[owner];
      check(profile?.verifiedAt,'Verify your wallet before checking in.',403);
      if (!profile.checkins.includes(today)) profile.checkins.push(today);
    });
    return this.read(owner);
  }
}
