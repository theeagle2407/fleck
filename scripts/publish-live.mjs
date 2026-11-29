import { createDecipheriv } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { gatewayCredentials, Gateway } from '../lib/gateway.mjs';
import { writeCloudEntry } from './cloud-entry.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(process.argv[2] || join(homedir(), 'Downloads', 'fleck'));

async function publish() {
  const env = parseEnv(readFileSync(join(source, '.env'), 'utf8'));
  if (!env.GATEWAY_KEY_FILE || !env.GATEWAY_VAULT_KEY)
    throw Error('The funded Fleck installation needs its original .env and vault key.');
  const key = JSON.parse(readFileSync(resolve(source, env.GATEWAY_KEY_FILE), 'utf8'));
  const config = gatewayCredentials(key, env.GATEWAY_VAULT_KEY);
  await new Gateway(config).authorization();
  const database = new DatabaseSync(resolve(source, env.FLECK_DB_PATH || '.data/live.sqlite'), {
    readOnly: true
  });
  let state;
  try {
    state = JSON.parse(database.prepare('SELECT snapshot FROM application WHERE id=1').get().snapshot);
  } finally {
    database.close();
  }
  if (!state.accounts || !state.offers || !state.boxes)
    throw Error('Could not read the existing Fleck installation.');
  // Validate the original vault before moving any funded account.
  for (const [owner, account] of Object.entries(state.accounts)) {
    if (!account.key) continue;
    const [iv, tag, data] = account.key.seal.split('.').map((s) => Buffer.from(s, 'base64url'));
    const dec = createDecipheriv('aes-256-gcm', config.vault, iv);
    dec.setAAD(Buffer.from(owner));
    dec.setAuthTag(tag);
    dec.update(data);
    dec.final();
  }
  state.sessions = {};
  state.challenges = {};
  const bundleDir = mkdtempSync(join(root, '.fleck-deploy-'));
  const secretDir = mkdtempSync(join(tmpdir(), 'fleck-credentials-'));
  try {
    const secrets = join(secretDir, 'secrets.json');
    writeFileSync(
      secrets,
      JSON.stringify({
        GATEWAY_ORGANIZATION_KEY: JSON.stringify(key),
        GATEWAY_VAULT_KEY: env.GATEWAY_VAULT_KEY
      }),
      { mode: 0o600 }
    );
    const entry = writeCloudEntry(bundleDir, state, config.vault);
    console.log(
      'Gateway credentials verified. First launch will import ' +
        Object.keys(state.offers).length +
        ' offers and ' +
        Object.keys(state.boxes).length +
        ' boxes.'
    );
    const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    const child = spawnSync(
      process.execPath,
      [wrangler, 'deploy', entry, '--config', join(root, 'wrangler.jsonc'), '--secrets-file', secrets],
      { cwd: root, stdio: 'inherit' }
    );
    if (child.error || child.status !== 0)
      throw Error('Deployment did not finish. Read the Wrangler message above.');
  } finally {
    rmSync(secretDir, { recursive: true, force: true });
    rmSync(bundleDir, { recursive: true, force: true });
  }
}
publish().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
