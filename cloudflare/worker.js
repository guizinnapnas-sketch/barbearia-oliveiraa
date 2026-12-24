const { init, files } = require('./db');
const { config, findRoute, allowed, currentUser, fail } = require('../app');

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };

function serveUpload(request, name) {
  const size = files.size(name);
  if (!size) return new Response('Não encontrado', { status: 404 });
  const head = { 'Content-Type': TYPES[name.split('.').pop()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' };
  let start = 0, end = size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (m && (m[1] || m[2])) {
    start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
    if (m[1] && m[2]) end = Math.min(+m[2], end);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206; head['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  return new Response(files.read(name, start, end), { status, headers: head });
}

class Barbearia {
  constructor(ctx, env) {
    config.setupToken = env.SETUP_TOKEN;
    config.maxUpload = 30e6;
    init(ctx.storage);
  }
  async fetch(request) {
    const url = new URL(request.url), p = url.pathname;
    const cookies = {};
    try {
      if (p.startsWith('/uploads/')) return serveUpload(request, p.slice(9));
      if (request.method !== 'GET' && request.headers.get('x-app') !== '1') fail(403, 'Requisição bloqueada.');
      const req = {
        ip: request.headers.get('cf-connecting-ip') || 'local',
        headers: { cookie: request.headers.get('cookie') || '', 'x-forwarded-proto': url.protocol.slice(0, -1) }
      };
      const res = { setHeader: (k, v) => { cookies[k] = v; } };
      const found = findRoute(request.method, p) || fail(404, 'Rota não encontrada.');
      let user = currentUser(req);
      if (!allowed(user, found.r.guard)) fail(403, 'Acesso negado.');
      const upload = p === '/api/admin/upload';
      const max = upload ? config.maxUpload : 1e5;
      const tooBig = () => fail(413, 'Arquivo grande demais (máx. 30 MB).');
      if (+request.headers.get('content-length') > max) tooBig();
      const raw = request.method === 'GET' ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
      if (raw.length > max) tooBig();
      // a leitura do corpo é assíncrona: confere a sessão e a permissão de novo
      user = currentUser(req);
      if (!allowed(user, found.r.guard)) fail(403, 'Acesso negado.');
      let body = {};
      if (!upload && raw.length) try { body = JSON.parse(raw) || {}; } catch { fail(400, 'Dados inválidos.'); }
      return json(found.r.fn({ req, res, user, body, raw, params: found.params, query: Object.fromEntries(url.searchParams) }), 200, cookies);
    } catch (e) {
      const status = e.status || (/CONFLICT/.test(e.message) ? 409 : 500);
      if (status === 500) console.error(e);
      return json({ error: e.status ? e.message : status === 409 ? 'Horário já ocupado.' : 'Erro interno. Tente novamente.' }, status);
    }
  }
}

// uma única instância guarda todos os dados, então não há duas reservas concorrendo
module.exports = {
  Barbearia,
  default: { fetch: (request, env) => env.APP.get(env.APP.idFromName('principal')).fetch(request) }
};
