import { createDecipheriv, hkdfSync } from 'node:crypto';

export function seedKey(vault) {
  return hkdfSync('sha256', vault, 'fleck-cloud', 'initial snapshot v1', 32);
}

export function unsealSeed(encoded, vault) {
  const packed = Buffer.from(encoded, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', seedKey(vault), packed.subarray(0, 12));
  decipher.setAuthTag(packed.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString());
}

// SQLite limits the size of each value. Split UTF-8 bytes rather than characters.
export class CloudStore {
  constructor(storage, binding, initialize) {
    this.storage = storage;
    this.sql = storage.sql;
    storage.transactionSync(() => {
      this.sql.exec('CREATE TABLE IF NOT EXISTS parts (id INTEGER PRIMARY KEY, data BLOB NOT NULL)');
      this.sql.exec(
        'CREATE TABLE IF NOT EXISTS configuration (id INTEGER PRIMARY KEY, binding TEXT NOT NULL)'
      );
      const saved = this.sql.exec('SELECT binding FROM configuration WHERE id=1').toArray()[0];
      if (saved && saved.binding !== binding) throw Error('Restore the original Fleck vault key.');
      if (!saved) {
        this.save(initialize());
        this.sql.exec('INSERT INTO configuration VALUES (1, ?)', binding);
      }
    });
  }
  snapshot() {
    const rows = this.sql.exec('SELECT data FROM parts ORDER BY id').toArray();
    return JSON.parse(Buffer.concat(rows.map((row) => Buffer.from(row.data))).toString());
  }
  save(value) {
    const bytes = Buffer.from(JSON.stringify(value));
    this.sql.exec('DELETE FROM parts');
    for (let offset = 0; offset < bytes.length; offset += 65536) {
      this.sql.exec('INSERT INTO parts VALUES (?, ?)', offset, bytes.subarray(offset, offset + 65536));
    }
  }
  update(work) {
    return this.storage.transactionSync(() => {
      const state = this.snapshot();
      const before = JSON.stringify(state);
      const result = work(state);
      if (result && typeof result.then === 'function')
        throw Error('Store changes must finish synchronously.');
      if (JSON.stringify(state) !== before) this.save(state);
      return result;
    });
  }
}
