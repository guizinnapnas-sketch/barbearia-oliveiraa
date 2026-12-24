// Servidor para Node 22
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { UPLOADS } = require('./db');
const { config, findRoute, allowed, currentUser, Err, fail } = require('./app');

// ---------- HTTP ----------
const readBody = (req, max) => new Promise((resolve, reject) => {
  const parts = []; let size = 0, over = false;
  req.on('data', (c) => { size += c.length; if (size > max) over = true; else parts.push(c); });
  req.on('end', () => (over ? reject(new Err(413, 'Arquivo grande demais (máx. 60 MB).')) : resolve(Buffer.concat(parts))));
  req.on('error', reject);
});
const MIME = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
function serveFile(req, res, file) {
  let st; try { st = fs.statSync(file); if (!st.isFile()) throw 0; } catch { res.writeHead(404); return res.end('Não encontrado'); }
  const ext = path.extname(file).slice(1);
  const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': /html|js|css/.test(ext) ? 'no-cache' : 'public, max-age=86400' };
  let start = 0, end = st.size - 1, code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); // iPhone exige Range para vídeo
  if (m && (m[1] || m[2])) {
    start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]);
    if (m[1] && m[2]) end = Math.min(+m[2], end);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    code = 206; head['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  head['Content-Length'] = end - start + 1;
  res.writeHead(code, head);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src https://www.google.com https://maps.google.com");
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    req.ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
    if (!p.startsWith('/api/')) {
      if (p.startsWith('/uploads/')) return serveFile(req, res, path.join(UPLOADS, path.basename(p)));
      const clean = p === '/' ? 'index.html' : p === '/admin' ? 'admin.html' : path.normalize(p).replace(/^[/\\]+/, '');
      return serveFile(req, res, path.join(__dirname, 'public', clean));
    }
    // proteção CSRF: escrita exige cabeçalho próprio, que outro site não consegue enviar
    if (req.method !== 'GET' && req.headers['x-app'] !== '1') fail(403, 'Requisição bloqueada.');
    const found = findRoute(req.method, p) || fail(404, 'Rota não encontrada.');
    const user = currentUser(req);
    if (!allowed(user, found.r.guard)) fail(403, 'Acesso negado.'); // permissão verificada ANTES de ler o corpo
    const upload = p === '/api/admin/upload';
    const raw = req.method === 'GET' ? Buffer.alloc(0) : await readBody(req, upload ? config.maxUpload : 1e5);
    let body = {};
    if (!upload && raw.length) try { body = JSON.parse(raw) || {}; } catch { fail(400, 'Dados inválidos.'); }
    const out = found.r.fn({ req, res, user, body, raw, params: found.params, query: Object.fromEntries(url.searchParams) });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(out));
  } catch (e) {
    const status = e.status || (/CONFLICT/.test(e.message) ? 409 : 500);
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.status ? e.message : status === 409 ? 'Horário já ocupado.' : 'Erro interno. Tente novamente.' }));
  }
});
server.listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('Barbearia Oliveira na porta', process.env.PORT || 3000));
