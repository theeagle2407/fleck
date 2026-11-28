import { escapeText } from './client.js';

export const boxWraps = ['cobalt','moss','coral','lilac'];

function boxWrap(theme) {
  return boxWraps.includes(theme) ? theme : 'cobalt';
}

function boxModel(caption,position) {
  const front = caption ? `<div class="box-print">
    <span class="box-wordmark">Fleck</span>
    <span class="box-caption">${escapeText(caption)}</span>
  </div>` : '';

  return `<div class="box-model box-model--${position}">
    <div class="box-shadow"></div>
    <div class="box-angle">
      <div class="box-body">
        <div class="box-face box-face--front"><i class="box-ribbon"></i>${front}</div>
        <div class="box-face box-face--right"><i class="box-ribbon"></i></div>
        <div class="box-face box-face--back"></div>
        <div class="box-face box-face--left"></div>
        <div class="box-face box-face--rim"></div>
        <div class="box-face box-face--lining"></div>
      </div>
      <div class="box-lid">
        <div class="box-face box-face--front"><i class="box-ribbon"></i></div>
        <div class="box-face box-face--right"><i class="box-ribbon"></i></div>
        <div class="box-face box-face--back"></div>
        <div class="box-face box-face--left"></div>
        <div class="box-face box-face--underside"></div>
        <div class="box-face box-face--top">
          <i class="box-ribbon"></i><i class="box-ribbon box-ribbon--across"></i>
          <span class="box-bow"><i></i><i></i><i></i><i></i><b></b></span>
        </div>
      </div>
    </div>
  </div>`;
}

export function artwork(theme='cobalt',opened=false,caption='Stock gift',grouped=false) {
  return `<div class="box-stage gift-art${opened?' opened':''}${grouped?' gift-art--group':''}"
      data-box-theme="${boxWrap(theme)}" aria-hidden="true">
    ${grouped ? boxModel('','companion') : ''}
    ${boxModel(caption,'main')}
  </div>`;
}

export function updateArtwork(stage,theme,caption) {
  stage.querySelector('.box-caption').textContent=caption;
  const wrap=boxWrap(theme);
  if (stage.dataset.boxTheme===wrap) return false;
  stage.dataset.boxTheme=wrap;
  return true;
}
