export const BASKET_BOX_LIMIT = 100;
export const BASKET_ASSET_LIMIT = 20;
export const CREATOR_PERCENT = 1;

export function allocateBasketPrice(price,weights) {
  let cumulativeWeight=0;
  let allocated=0n;
  return weights.map(weight=>{
    cumulativeWeight+=weight;
    const next=price*BigInt(cumulativeWeight)/100n;
    const allocation=next-allocated;
    allocated=next;
    return allocation;
  });
}

export const basketCreatorFee = subtotal => subtotal*BigInt(CREATOR_PERCENT)/100n;
