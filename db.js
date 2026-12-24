// Banco de dados SQLite (persistente em DATA_DIR)
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const { SCHEMA, seed } = require('./schema');

const db = new DatabaseSync(path.join(DATA, 'barbearia.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
db.exec(SCHEMA);

const q = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

seed({ one, run, tx });
const files = {
  write: (name, buf) => fs.writeFileSync(path.join(UPLOADS, path.basename(name)), buf),
  remove: (name) => fs.rmSync(path.join(UPLOADS, path.basename(name)), { force: true })
};

module.exports = { q, one, run, tx, files, UPLOADS };
