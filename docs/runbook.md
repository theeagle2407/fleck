# Publish the full Fleck app

The Cloudflare Worker serves the frontend. A SQLite-backed Durable Object runs the same wallet, order, gift, basket and campaign handlers as the local Node server. Cloudflare stores the organization credential and vault key as encrypted Worker secrets.

## Move an existing installation

1. Stop the funded local Node server with Control+C. Keep it stopped once you start using the cloud app, so two installations cannot act on different copies of the same balance.
2. Keep a private backup of the original SQLite database, its matching vault key and organization credential. The publishing command reads the original database in read-only mode. Browser sign-ins start fresh on the public origin.
3. From this release folder, use Node.js 22.13 or later and run

```bash
npm ci
npm test
npx wrangler login
npm run deploy -- "$HOME/Downloads/fleck"
```

Use the same Cloudflare account and Worker name as your existing Fleck site. Open the root HTTPS URL printed by Wrangler. The deploy script authenticates with Gateway and verifies the existing encrypted account keys before publishing. It gives the Worker an encrypted snapshot for the first launch. Subsequent deployments retain the live database. The local source folder must contain its original .env and SQLite file. If yours is elsewhere, pass its path as the final argument.

## Verify from the public URL

Open the homepage in a private window. The navigation should say **Connect wallet**. The response from **/api/session** should contain **available: true** and should not contain **reviewOnly: true**. Connect a wallet and sign the login message. Check **Wallet → Gift links** with the original sender account, then **Gift**, **Basket** and **Swap**. A wallet login is sufficient for this check. Real orders require separate approval. Old links beginning with 127.0.0.1 can use the same hash path after the new public origin.

The existing Base purchase settled. Its recipient delivery is pending at the last recorded check. Use the existing gift to reconcile delivery once Gateway is ready. State on your Mac stops reflecting new activity after migration.

## Local development

Run `npm ci`, `npm test`, then `npm start`. Open http://127.0.0.1:4317. To configure a fresh local server for Gateway, run `npm run gateway:setup` with a developer organization key, then `npm run gateway:ready`. Keep local credentials and databases outside Git.
