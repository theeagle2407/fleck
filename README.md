<h1 align="center">Fleck</h1>
<p align="center"><strong>Stock, wrapped.</strong></p>
<p align="center">
  <a href="https://fleck.theeagle2407.workers.dev/">Open Fleck</a> ·
  <a href="https://fleck.theeagle2407.workers.dev/#gifts/new">Design a gift</a>
</p>

Fleck is a web app for buying, selling, and sharing tokenized stocks. Send assets in a sealed gift, publish a basket others can buy, or fund a campaign that distributes boxes to a group.

![Three Fleck gift boxes in indigo, coral, and moss wrapping](docs/fleck-cover.webp)

## Why we built Fleck

The idea behind Fleck came from what tokenization changes about a stock position. A stock token is designed to track an underlying share price. Because fractional units can move between compatible wallets, someone can receive a small position through a gift or a community reward and follow its value before making a trade of their own.

Sending an asset still leaves the sender with questions. They need to know what is reserved, who can claim it, and whether it reached the right wallet. A wrapped present inspired how we put those steps together. The sender sets something aside and adds a note. The recipient opens the box when they are ready. Fleck tracks the claim and the transfer so both sides can see what happened.

## True Markets Gateway integration

Gateway provides the trading wallets and executes orders and transfers. Fleck stores the gift and its claim rules and keeps the assets reserved for that box out of the sender’s spendable balance.

| Gateway surface | How Fleck uses it |
| --- | --- |
| **Catalog and prices** | Reads spot listings and reference prices across Base, Robinhood Chain, and Solana. The asset ID and network follow each token from selection through settlement. |
| **Accounts and balances** | Provisions a Gateway account when a user sets up funding. **Add funds** shows the trading wallet address and settlement token for the selected network. |
| **Quotes and orders** | Prepares an order, shows the estimated quantity and fees, and checks the funded balance and any checkout limit. Fleck submits the signed payloads after the user approves the quoted order and records the actual fill. |
| **Transfers** | Opening a box prepares a transfer from the sender’s trading wallet using the reserved inventory. Fleck checks the quoted asset, amount, and destination and records the delivery once Gateway confirms it. |

### How signing works

Your browser wallet proves your Fleck identity and signs the terms of a purchase or reservation. The Gateway trading wallet holds the funded balance and filled assets. Fleck’s server exchanges its organization key for a Gateway token, scopes calls with `TM-On-Behalf-Of`, and signs execution payloads with the associated user’s P-256 key. Fleck encrypts these signer keys at rest with AES-256-GCM. [Gateway signing](https://docs.truemarkets.co/gateway/requests-and-signing/) · [Fleck Gateway client](lib/gateway.mjs)

### Architecture

The Cloudflare Worker serves the public app and routes API requests to a SQLite-backed Durable Object. The local Node server uses the same API handlers for wallet sessions, checkout, and gift delivery. [Cloudflare entry point](cloud/app.mjs) · [Shared API](lib/api.mjs)

```mermaid
flowchart TD
    Wallet["Browser and wallet"] -->|"Gift actions and approvals"| Worker["Cloudflare Worker"]
    Worker --> Fleck["Fleck API in Durable Object"]
    Fleck <-->|"Reservations and receipts"| Store["SQLite storage"]
    Fleck <-->|"Balances, orders, transfers"| Gateway["True Markets Gateway"]
    Gateway --> Network["Onchain settlement"]
```

### When settlement takes time

The purchase credits the sender’s trading wallet. Opening the gift transfers stock to the recipient. **Check delivery** looks up the saved Gateway transfer. If a capped gift arrives with a fee deducted from the stock, Fleck checks the original on-chain receipt for the actual recipient credit and the sender’s authorized debit before completing delivery. [Gift checkout](lib/gift-checkout.mjs) · [Gift delivery and tracking](lib/commerce.mjs) · [Transfer reconciliation](lib/trading.mjs)

## How Fleck works

1. **Compose.** In **Gift**, add one or more assets, choose the wrapping, and write a note. Use **Preview gift → Unwrap preview** to try the recipient experience as a signed-out visitor.
2. **Review.** Connect a wallet and choose **Review gift**. Buy the contents through Gateway or use assets you already hold in the trading wallet. Review the amounts and fees before approving.
3. **Seal and share.** Approve the reservation for an addressed gift or a claim link. Share the link so recipients can reach their boxes. A single link can make several boxes available under the same rules.
4. **Claim and open.** The recipient connects an eligible wallet, claims the box, and selects **Open box** to start delivery.
5. **Track.** The sender can view claims, pending deliveries, and settled transfers in **Wallet → Gift links**.

### More ways to use Fleck

| Feature | What it supports |
| --- | --- |
| **Basket** | Publish a weighted mix of 2–20 assets. Buyers choose a box count and review the asset orders and any creator payment. |
| **Campaigns** | Reserve rewards for a group and distribute them through first-come claims or a draw, with optional wallet and activity requirements. |
| **Mystery boxes** | Buy a sealed box from stocked inventory, then open it to receive the asset drawn from that pool. |
| **Swap** | Buy or sell listed stock tokens using the funded trading balance for that network. |

On Base, a recipient can use **Add funds** to move a supported stock token from their connected wallet to their trading balance. **Swap → Sell** credits USDC to that balance, and **Withdraw** sends it to a Base wallet.

## Run and verify

Use Node.js 22.13 or later.

```bash
npm ci
npm start
```

The local app lets you browse the catalog and design a gift. The runbook covers configuring Gateway credentials for funded orders and deploying to Cloudflare. [Open the local app](http://127.0.0.1:4317) · [Setup and deployment](docs/runbook.md)

| Command | What it verifies |
| --- | --- |
| `npm test` | 42 automated tests cover wallet sign-in, signed checkout, basket budgets, claims, delivery retries, and fee-adjusted receipt matching. |
| `npm run test:cloud` | Exercises wallet sign-in, a signed order against Gateway fixtures, and persistence after a restart in the local Cloudflare runtime. |

## End-to-end proof on Base

The NVIDIA gift was opened in Fleck and delivered **0.00668838 NVDAc** to the recipient’s wallet on Base. On December 1, 2026, the recipient deposited **0.00667 NVDAc** into their Fleck trading wallet, sold it, and received **0.994789 USDC** back in their connected wallet.

![Opened NVIDIA gift in Fleck showing Delivered to your wallet and 0.00668838 NVDAc on Base](docs/fleck-gift-delivered.webp)

| Step | Verified movement | Receipt |
| --- | --- | --- |
| Buy | The sender’s trading wallet received **0.00672147 NVDAc**. | [BaseScan](https://basescan.org/tx/0xa3b2ff6e7d34166e1fc874069105ea69b0a7b255f90edec41a8b83d0834d021c) |
| Open gift | The recipient’s wallet received **0.00668838 NVDAc**. | [BaseScan](https://basescan.org/tx/0x645fb53f491bee4f2dbcd1c4cc03ce58c5ab024b8acee08fd91fd668232225d7) |
| Add funds | The recipient moved **0.00667 NVDAc** into their trading wallet. | [BaseScan](https://basescan.org/tx/0xbb3a83c25508bf83ffc3b5c1bcaf780a57c49a7cc9985a95ea3f31ace4d0a9dc) |
| Swap | Selling **0.00667 NVDAc** credited **1.049201 USDC** to the trading wallet. | [BaseScan](https://basescan.org/tx/0x58ae373f441002469d47eb1dad9a8469e5baf926c3084bae903ebfd3deecb704) |
| Withdraw | A **1 USDC** debit from the trading wallet credited **0.994789 USDC** to the recipient’s wallet. | [BaseScan](https://basescan.org/tx/0xc29bd1622ac8523b659d457361b26882868fc5836e7dbbf1fa355d361b9ac5eb) |

A separate Apple gift credited **0.00276286 AAPLc** after a **0.00001488 AAPLc** deduction. The deployed box showed a reconciliation error during that test. The receipt verifies the actual credit, and the updated reconciliation code checks the saved transfer before clearing its reservation. [Apple purchase](https://basescan.org/tx/0xff7b9e0d653e9c5a50f83cb1abfb4368f90c98e96b8907572520e94649861761) · [Apple delivery](https://basescan.org/tx/0x3594ad3bedc2c0dabf8a92f45e747f44770d523666a4d04e2511200d38caa40a)

Built for [True Markets](https://truemarkets.co/).
