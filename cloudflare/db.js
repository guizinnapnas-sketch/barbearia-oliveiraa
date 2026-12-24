// Mesmo banco, agora no SQLite de um Durable Object (plano gratuito da Cloudflare)
const { SCHEMA, seed } = require('../schema');
let storage;
const q = (sql, ...p) => storage.sql.exec(sql, ...p).toArray();
const one = (sql, ...p) => q(sql, ...p)[0];
const run = (sql, ...p) => { q(sql, ...p); return { lastInsertRowid: one('SELECT last_insert_rowid() id').id }; };
const tx = (fn) => storage.transactionSync(fn);

const CHUNK = 1024 * 1024; // cada linha aceita até 2 MB
const files = {
  write(name, buf) {
    tx(() => { for (let i = 0, n = 0; i < buf.length; i += CHUNK, n++) q('INSERT INTO files VALUES(?,?,?,?)', name, n, buf.length, buf.subarray(i, i + CHUNK)); });
  },
  remove: (name) => q('DELETE FROM files WHERE name=?', name),
  size: (name) => one('SELECT size FROM files WHERE name=? AND part=0', name)?.size,
  read(name, start, end) {
    const rows = q('SELECT part,data FROM files WHERE name=? AND part BETWEEN ? AND ? ORDER BY part', name, Math.floor(start / CHUNK), Math.floor(end / CHUNK));
    const all = Buffer.concat(rows.map((r) => Buffer.from(r.data)));
    const offset = start - rows[0].part * CHUNK;
    return all.subarray(offset, offset + end - start + 1);
  }
};
function init(s) {
  storage = s;
  storage.sql.exec(SCHEMA);
  storage.sql.exec('CREATE TABLE IF NOT EXISTS files(name TEXT, part INTEGER, size INTEGER, data BLOB, PRIMARY KEY(name,part))');
  seed({ one, run, tx });
}
module.exports = { q, one, run, tx, files, init };
