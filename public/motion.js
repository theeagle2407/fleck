const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const hover = matchMedia('(hover: hover) and (pointer: fine)');
const easing = 'cubic-bezier(.2,.7,.25,1)';
const running = new Map();

function play(element,frames,duration,delay=0) {
  if (reduced.matches || !element?.animate) return;
  running.get(element)?.cancel();
  const animation=element.animate(frames,{duration,delay,easing,fill:'backwards'});
  running.set(element,animation);
  function clear() {
    if (running.get(element)===animation) running.delete(element);
  }
  animation.addEventListener('finish',clear,{once:true});
  animation.addEventListener('cancel',clear,{once:true});
}

function entrance(element,distance=8,delay=0) {
  play(element,[
    {opacity:.62,transform:'translateY('+distance+'px)'},
    {opacity:1,transform:'translateY(0)'}
  ],270,delay);
}

export function boxEntrance(stage,switched=false) {
  if (!stage) return;
  play(stage.querySelector('.box-model--main'),[
    {transform:'translateY(16px) scale(.94)',opacity:.5},
    {transform:'translateY(-3px) scale(1.01)',offset:.78},
    {transform:'translateY(0) scale(1)',opacity:1}
  ],switched?390:610);
  play(stage.querySelector('.box-model--companion'),[
    {transform:'translate(-13px, 12px)',opacity:.3},
    {transform:'translate(0, 0)',opacity:1}
  ],switched?430:660,65);
}

export function openBoxArt(stage,receipt) {
  if (reduced.matches || !stage) return;
  stage.dataset.boxRevealed='';
  const model=stage.querySelector('.box-model--main');
  const duration=880;
  play(model,[
    {transform:'translateY(calc(-1 * var(--box-drop)))'},
    {transform:'translateY(0)'}
  ],duration);
  play(model.querySelector('.box-lid'),[
    {transform:'var(--lid-closed)'},
    {transform:'translateY(calc(var(--box-edge) * -.53))',offset:.30},
    {transform:'var(--lid-open)'}
  ],duration);
  entrance(receipt,8,290);
}

export function dialogEntrance(body,confirmed) {
  entrance(body,confirmed?8:5);
  if (confirmed) {
    play(body.querySelector('.receipt-amount'),[
      {transform:'translateY(5px)',opacity:.65},
      {transform:'translateY(0)',opacity:1}
    ],310,55);
  }
}

export function animateTotal(element,value) {
  if (element.textContent===value) return;
  element.textContent=value;
  play(element,[
    {transform:'translateY(3px)',opacity:.6},
    {transform:'translateY(0)',opacity:1}
  ],200);
}

export function connectMotion(root) {
  let page, panel, stage, frame=0, x=0, y=0;

  function resetTilt() {
    if (frame) cancelAnimationFrame(frame);
    frame=0;
    stage?.style.removeProperty('--box-pitch');
    stage?.style.removeProperty('--box-yaw');
    stage=null;
  }

  root.addEventListener('pointermove',event=>{
    if (reduced.matches || !hover.matches || event.pointerType==='touch') return;
    const target=event.target.closest?.('.fleck-home .gift-art, .preview .gift-art, .box-delivery .gift-art');
    if (stage!==target) resetTilt();
    if (!target) return;
    stage=target;
    x=event.clientX;
    y=event.clientY;
    if (frame) return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      if (!stage?.isConnected) return resetTilt();
      const rect=stage.getBoundingClientRect();
      const dx=(x-rect.left)/rect.width-.5;
      const dy=(y-rect.top)/rect.height-.5;
      stage.style.setProperty('--box-pitch',dy*-16+'deg');
      stage.style.setProperty('--box-yaw',dx*24+'deg');
    });
  },{passive:true});
  root.addEventListener('pointerleave',resetTilt);
  hover.addEventListener('change',resetTilt);
  reduced.addEventListener('change',()=>{
    if (!reduced.matches) return;
    resetTilt();
    for(const animation of running.values()) animation.cancel();
    running.clear();
  });

  return (route,variant)=>{
    const newPage=page!==route;
    const switched=panel!==variant;
    page=route;
    panel=variant;
    if (stage && !stage.isConnected) resetTilt();
    if (!newPage && !switched) return;

    if (newPage) {
      entrance(root.querySelector('.page-head, .gift-heading, .fleck-order h1'));
      entrance(root.querySelector('.duo > form, .trade-form, .gallery, .wallet-overview, .gift-layout > div, .gift-letter'),9,45);
    } else if (route!=='home') {
      entrance(root.querySelector('.trade-form, .wallet-overview, .gallery, .wallet-tabs + .panel'),5);
    }
    entrance(root.querySelector('.fleck-ticket'),7,newPage?85:0);
    if (newPage && route==='home') entrance(root.querySelector('.home-purchase'),6,135);
    boxEntrance(root.querySelector('.gift-art:not(.opened)'),!newPage);
  };
}
