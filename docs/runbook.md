# Run and review Fleck

Use Node.js 22.13 or later. From the repository root, run `npm ci`, `npm test`, then `npm start`. Open [Fleck on port 4317](http://127.0.0.1:4317).

## Review the integration

- [Gift composer](http://127.0.0.1:4317/#gifts/new) reads the live catalog and supports recipient previews before sign-in.
- [Purchase receipt](http://127.0.0.1:4317/#receipt) includes a BaseScan link. **Verify on Base** checks the confirmed transaction, block, USDC debit, and NVDAC credit.
- `npm test` runs the isolated Gateway and settlement scenarios, including wallet approvals, checkout limits, delivery retries, and basket and campaign reservations.

## Configure funded trading

Download an organization API key JSON from the [True Markets developer dashboard](https://dashboard.truemarkets.co) and keep it outside the repository. Stop the server with Control+C, then run

```bash
npm run gateway:setup
npm run gateway:ready
npm start
```

When asked for the key path, drag the JSON file into Terminal and press Return. Setup creates or preserves the vault key. Back up the SQLite database and its matching vault key separately from the source.

Connect a browser wallet and open **Add funds** to get the deposit address and settlement token for the selected network. Review the current quote and its fees before approving. The purchase limit covers the order debits. Funding and the delivery reserve have their own costs. Review [True Markets go-live guidance](https://docs.truemarkets.co/gateway/go-live/).

The sender can use **Wallet → Gift links → Track gift**. The recipient claims the sealed box and opens it to initiate delivery. `npm run gateway:delivery` reads the current status of the saved transfer. After both transactions settle, `npm run gateway:proof` compares the Gateway records and chain receipts and prints the explorer links.

## Publish the reviewer build

From the repository root, create the deployable folder and publish it with a signed-in Vercel CLI session.

```bash
fleck_review_dir="$(npm run --silent review:build)" &&
  npx --yes vercel@68.0.0 deploy "$fleck_review_dir" --prod
```

For a new Vercel project, choose your account scope, name the project **fleck**, and use `./` as the project directory. For later deploys, link the generated folder to the same project.

The generated app opens at the recorded purchase and exposes read-only endpoints for the live Gateway catalog, reference prices, and Base receipt verification. Try the deployed URL in a signed-out browser and run **Design a gift → Preview gift → Unwrap preview** and **Verify on Base**. The export is built from this source and uses public reads, so it needs no Gateway credentials.

For the funded server, run the full Node application against persistent storage. Set `FLECK_PUBLIC_ORIGIN` to the HTTPS origin and `FLECK_DB_PATH` to the persistent SQLite path if needed. Configure the Gateway credential and vault key on that host.
