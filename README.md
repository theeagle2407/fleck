<h1 align="center">Fleck</h1>
<p align="center"><strong>Stock, wrapped.</strong></p>
<p align="center">
  <a href="https://fleck.theeagle2407.workers.dev/">Open Fleck</a> ·
  <a href="https://fleck.theeagle2407.workers.dev/#gifts/new">Design a gift</a>
</p>

Fleck is an app for buying, selling, and sharing tokenized stocks. You can send assets in a sealed gift, publish a basket that others can buy, or fund boxes for a community.

![Three Fleck gift boxes in indigo, coral, and moss wrapping](docs/fleck-cover.webp)

## Why we built Fleck

The question behind Fleck was what someone could do with a stock position after buying it. A tokenized stock is an onchain asset designed to track an underlying share price. Its fractional units can move between compatible wallets. A gift or a community reward can give someone a small position whose value they can follow before making a trade of their own.

The experience takes its cues from wrapping a present. The sender includes a note and decides who can claim the box. The recipient gets a moment to open it. Fleck keeps a record that shows the sender when the asset reaches the recipient’s wallet.

## True Markets Gateway integration

Gateway provides the trading wallets and executes orders and transfers. Fleck handles the box, the claim rules, and the inventory reserved for each recipient.

| Gateway surface | How Fleck uses it |
| --- | --- |
| **Catalog and prices** | Reads live listings across Base, Robinhood Chain, and Solana. Each order keeps the listing’s asset ID and network. |
| **Accounts and balances** | Sets up a Gateway account for each funded user and reads their settlement address and balances. |
| **Orders** | Shows the quoted quantity, fee, and maximum debit. The connected wallet approves the order before Fleck submits the signed execution payloads. |
| **Transfers** | Prepares a separate transfer from the sender’s trading wallet when the recipient opens the box. Fleck checks the asset, amount, and destination and tracks the outcome. |

The browser wallet signs Fleck’s sign-in and order approvals. The backend exchanges its organization key for a Gateway access token, scopes calls with `TM-On-Behalf-Of`, and signs Gateway payloads with a per-user P-256 key stored encrypted. The API runs in a Cloudflare Durable Object with SQLite storage. [Gateway signing](https://docs.truemarkets.co/gateway/requests-and-signing/) · [Gateway client](lib/gateway.mjs) · [Cloudflare backend](cloud/app.mjs)

```mermaid
flowchart TD
    Wallet["Browser and wallet"] -->|"Gift actions and signed approvals"| Fleck["Fleck API on Cloudflare"]
    Fleck <-->|"Gift and order state"| Store["SQLite storage"]
    Fleck <-->|"Balances, orders, transfers"| Gateway["True Markets Gateway"]
    Gateway -->|"Onchain settlement"| Network["Settlement network"]
```

## How Fleck works

1. **Compose.** Add assets and amounts, choose the wrapping, and write a note. Try the recipient experience as a signed-out visitor with **Preview gift → Unwrap preview**.
2. **Fund and seal.** Buy the contents through Gateway or use assets already held in your trading wallet. Fleck reserves the assets for each sealed box.
3. **Claim and open.** Send an addressed gift or share a claim link. The recipient connects their wallet, claims the gift, and selects **Open box** to start delivery.
4. **Track.** **Wallet → Gift links** shows which boxes have been claimed, which transfers are pending, and which have settled.

**Baskets** let a creator publish an allocation that buyers can purchase in multiple boxes. **Campaigns** distribute funded boxes by first-come claims or a draw. **Mystery boxes** draw from stocked pools. **Swap** offers direct buys and sells.

## Run Fleck locally

Use Node.js 22.13 or later.

```bash
npm ci
npm test
npm run test:cloud
npm start
```

[Open the local app](http://127.0.0.1:4317) · [Gateway setup and Cloudflare deployment](docs/runbook.md)

> **Verified transaction on Base.** A Gateway purchase debited **1.00 USDC** and credited **0.00672147 NVDAC** to the sender’s trading wallet. Recipient delivery was pending at the last recorded check. [View the confirmed purchase on BaseScan](https://basescan.org/tx/0xa3b2ff6e7d34166e1fc874069105ea69b0a7b255f90edec41a8b83d0834d021c)

Built for [True Markets](https://truemarkets.co/).
