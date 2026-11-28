<img src="public/fleck.png" width="52" height="52" alt="Fleck mark">

# Fleck

**Stock, wrapped.**

Fleck lets you buy a tokenized stock, wrap it with a personal note, and send it to someone as a gift. They open the box and get the stock token in their own wallet. The sender can follow the gift from purchase to delivery.

Built for the **True Markets Call for Builders** on DevSpot.

## Try the gift

Open **Gift**, pick a stock from the live catalog, and add your message. Choose **Preview gift → Unwrap preview** to see the recipient's experience without a wallet or funds. The app also supports stock swaps, reusable baskets, and funded community campaigns.

The **Purchase receipt** page verifies a real gift checkout on Base. Fleck paid **1.00 USDC** and received **0.00672147 NVDAC** on November 28, 2026. At the last recorded check, the recipient transfer was pending after Gateway returned HTTP 503 during transfer preparation. [Verify the purchase on BaseScan](https://basescan.org/tx/0xa3b2ff6e7d34166e1fc874069105ea69b0a7b255f90edec41a8b83d0834d021c)

## True Markets Gateway

| Step | What Fleck does with Gateway |
| --- | --- |
| Choose a stock | Loads stock listings and reference prices for Base, Robinhood Chain, and Solana. |
| Set up funding | Provisions per-user settlement wallets and reads available balances. |
| Buy for a gift | Creates an order quote and shows the estimated stock, fee, and maximum debit. Fleck executes only after the sender signs the approval. |
| Open the gift | After the sender seals the purchased stock, Fleck prepares and reconciles a Gateway transfer to the recipient’s address when they open the box. Purchase and delivery receipts stay distinct. |

The browser wallet provides user approvals. Fleck’s Node server exchanges the organization key for a Gateway token, acts on behalf of the associated user, and signs Gateway payloads with that user’s encrypted server-held signer. [Gateway documentation](https://docs.truemarkets.co/gateway/)

## Run locally

Requires Node.js 22.13 or later.

```bash
npm ci
npm test
npm start
```

[Open Fleck locally](http://127.0.0.1:4317) · [Gateway setup and demo deployment](docs/runbook.md)

| Path | Responsibility |
| --- | --- |
| [`public/`](public/) | Gift composer, recipient experience, stock catalog, and wallet UI |
| [`lib/`](lib/) and [`server.mjs`](server.mjs) | Gateway client, signed approvals, checkout, transfers, and SQLite |
| [`scripts/`](scripts/) and [`test/`](test/) | Review build, transaction verification, and automated tests |
