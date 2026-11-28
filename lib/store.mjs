import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class Store {
  constructor(path, initialize) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    this.db.exec('CREATE TABLE IF NOT EXISTS application (id INTEGER PRIMARY KEY CHECK (id=1), snapshot TEXT NOT NULL)');
    this.db.prepare('INSERT OR IGNORE INTO application VALUES (1, ?)').run(JSON.stringify(initialize()));
    this.read = this.db.prepare('SELECT snapshot FROM application WHERE id=1');
    this.write = this.db.prepare('UPDATE application SET snapshot=? WHERE id=1');
  }
  snapshot() {
    return JSON.parse(this.read.get().snapshot);
  }
  update(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const state = this.snapshot();
      const result = work(state);
      if (result && typeof result.then === 'function') throw Error('Store changes must finish synchronously.');
      this.write.run(JSON.stringify(state));
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  close() { this.db.close(); }
}
