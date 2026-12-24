const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '..');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return resolve.call(this, req === './db' ? path.join(root, 'cloudflare/db.js') : req, ...a); };
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(process.env.DATA_DIR, 'do.db'));
let depth = 0;
const storage = {
  sql: { exec(sql, ...p) {
    if (sql.includes('CREATE ')) { db.exec(sql); return { toArray: () => [] }; }
    const rows = db.prepare(sql).all(...p); return { toArray: () => rows };
  } },
  transactionSync(fn) {
    const sp = 's' + depth++;
    db.exec('SAVEPOINT ' + sp);
    try { const r = fn(); db.exec('RELEASE ' + sp); return r; } catch (e) { db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`); throw e; } finally { depth--; }
  }
};
const { Barbearia } = require(path.join(root, 'cloudflare/worker.js'));
const app = new Barbearia({ storage }, { SETUP_TOKEN: process.env.SETUP_TOKEN });
http.createServer(async (req, res) => {
  const parts = []; for await (const c of req) parts.push(c);
  const headers = { ...req.headers, 'cf-connecting-ip': req.headers['x-forwarded-for'] || '0' };
  delete headers.connection; delete headers['content-length'];
  const r = await app.fetch(new Request('http://x' + req.url, { method: req.method, headers, body: parts.length ? Buffer.concat(parts) : undefined }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(process.env.PORT, () => console.log('sim'));
