import { artwork } from './box-art.js';
import { button } from './views.js';
import { purchaseRecord as record } from './purchase-record.js';

export function receiptView(reviewOnly=false) {
  const when=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(record.timestamp));
  const explorer='https://basescan.org/tx/'+record.hash;
  return `<section class="receipt-page">
    <div class="page-head receipt-heading">
      <h1>Purchase receipt</h1>
      <p>Fleck bought tokenized NVIDIA stock for a gift through True Markets.</p>
      ${reviewOnly?'<span class="small muted">Read-only demo</span>':''}
    </div>
    <div class="receipt-layout">
      <section class="receipt-paper" aria-labelledby="receipt-title">
        <div class="receipt-paper-top"><span>Fleck gift checkout</span><span class="pill good">Confirmed on Base</span></div>
        <h2 id="receipt-title">${record.stockAmount} <span>${record.token}</span></h2>
        <dl class="receipt-facts">
          <div><dt>Total paid</dt><dd>${record.paymentAmount} ${record.paymentToken}</dd></div>
          <div><dt>Execution</dt><dd>True Markets Gateway</dd></div>
          <div><dt>Settled</dt><dd><time datetime="${record.timestamp}">${when}</time></dd></div>
          <div><dt>Block</dt><dd>${record.block.toLocaleString()}</dd></div>
        </dl>
        <div class="receipt-actions">
          <a class="button" href="${explorer}" target="_blank" rel="noopener noreferrer">View on BaseScan ↗</a>
          ${button('Verify on Base','verify-receipt',{className:'secondary'})}
        </div>
        <p id="receipt-verification" class="form-status" role="status" hidden></p>
      </section>
      <aside class="receipt-wrap">
        ${artwork('lilac',false,record.token)}
        <div class="receipt-delivery">
          <div><h2>Gift delivery</h2><span class="pill">Last recorded status · Pending</span></div>
          <p>The purchase credited the sender’s trading wallet. The gift delivery has its own receipt.</p>
        </div>
      </aside>
    </div>
    <nav class="receipt-next" aria-label="Explore Fleck">
      <a href="#gifts/new">Design a gift <span aria-hidden="true">→</span></a>
      <a href="#stocks">Browse live stocks <span aria-hidden="true">→</span></a>
    </nav>
  </section>`;
}
