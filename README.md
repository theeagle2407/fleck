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

The purchase credits the sender’s trading wallet. Delivery is a later transfer to the recipient. During a Gateway interruption, the box can show **Delivery pending** while its assets stay reserved. **Check delivery** looks up a saved transfer and checks its terms before retrying. Fleck marks a box delivered after all its transfers settle. [Gift checkout](lib/gift-checkout.mjs) · [Gift delivery and tracking](lib/commerce.mjs)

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

## Run and verify

Use Node.js 22.13 or later.

```bash
npm ci
npm start
```

The local app lets you browse the catalog and design a gift. The runbook covers configuring Gateway credentials for funded orders and deploying to Cloudflare. [Open the local app](http://127.0.0.1:4317) · [Setup and deployment](docs/runbook.md)

| Command | What it verifies |
| --- | --- |
| `npm test` | 41 automated tests cover wallet sign-in, signed checkout, basket budgets, claims, delivery retries, and receipt matching. |
| `npm run test:cloud` | Exercises wallet sign-in, a signed order against Gateway fixtures, and persistence after a restart in the local Cloudflare runtime. |

> **Verified transaction on Base.** A Gateway purchase debited **1.00 USDC** and credited **0.00672147 NVDAC** to the sender’s trading wallet. Recipient delivery was pending at the last recorded check. [View the confirmed purchase on BaseScan](https://basescan.org/tx/0xa3b2ff6e7d34166e1fc874069105ea69b0a7b255f90edec41a8b83d0834d021c)

Built for [True Markets](https://truemarkets.co/).
