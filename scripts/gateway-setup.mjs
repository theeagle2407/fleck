import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';
import { Gateway, loadGatewayConfig } from '../lib/gateway.mjs';

async function keyPath(saved) {
  if (process.argv[2]) return process.argv[2];
  const terminal=createInterface({input:process.stdin,output:process.stdout});
  try {
    return await terminal.question(saved ?
      'True Markets organization key JSON path (Return keeps your current file): ' :
      'Drag your downloaded True Markets organization key JSON here and press Return: ');
  } finally { terminal.close(); }
}
function priorSigner(dbPath) {
  if (!existsSync(dbPath)) return false;
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try {
    const record=db.prepare('SELECT snapshot FROM application WHERE id=1').get();
    return Object.values(JSON.parse(record.snapshot).accounts).some(account=>account.key);
  } finally { db.close(); }
}
async function setup() {
  const current=existsSync('.env')?readFileSync('.env','utf8'):'';
  const saved=parseEnv(current);
  const supplied=(await keyPath(saved.GATEWAY_KEY_FILE)).trim();
  const entered=supplied.replace(/^(['"])(.*)\1$/,'$2').replace(/\\ /g,' ');
  const location=entered || saved.GATEWAY_KEY_FILE;
  if (!location) throw new Error('Provide the path to the organization key JSON file.');
  const keyFile=resolve(location.replace(/^~\//,homedir()+'/'));
  if (/["\r\n]/.test(keyFile)) throw new Error('Use a key file path without quotes or line breaks.');
  const oldVault=process.env.GATEWAY_VAULT_KEY || saved.GATEWAY_VAULT_KEY;
  const dbPath=process.env.FLECK_DB_PATH || saved.FLECK_DB_PATH || '.data/live.sqlite';
  if (!oldVault && priorSigner(dbPath)) {
    throw new Error('This database contains a trading wallet. Restore its original vault key before configuring Gateway.');
  }
  const vault=oldVault || randomBytes(32).toString('base64url');
  const gateway=new Gateway(loadGatewayConfig({GATEWAY_KEY_FILE:keyFile,GATEWAY_VAULT_KEY:vault}));
  await gateway.authorization();
  const kept=current.split(/\r?\n/).filter(line=>
    !/^\s*(?:export\s+)?GATEWAY_(KEY_FILE|VAULT_KEY)\s*=/.test(line)).join('\n').trimEnd();
  const temp='.env.gateway-'+randomBytes(6).toString('hex');
  writeFileSync(temp,(kept?kept+'\n':'')+'GATEWAY_KEY_FILE="'+keyFile+'"\nGATEWAY_VAULT_KEY='+vault+'\n',
    {mode:0o600,flag:'wx'});
  renameSync(temp,'.env');
  console.log('True Markets accepted the organization key. Fleck saved the local configuration.');
}
setup().catch(error=>{ console.error(error.message);process.exitCode=1; });
