import { createCipheriv, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedKey } from '../cloud/state.mjs';

export function writeCloudEntry(bundleDir, state, vault) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', seedKey(vault), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  const seed = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  const entry = join(bundleDir, 'entry.mjs');
  writeFileSync(
    entry,
    "import {FleckState as BaseState} from '../cloud/app.mjs';\n" +
      "export {default} from '../cloud/app.mjs';\n" +
      'export class FleckState extends BaseState { static seed = ' +
      JSON.stringify(seed) +
      '; }\n',
    { mode: 0o600 }
  );
  return entry;
}
