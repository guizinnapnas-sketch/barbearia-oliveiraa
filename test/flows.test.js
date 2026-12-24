const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bo-'));
const BASE = 'http://127.0.0.1:3999';
let srv;
const start = () => new Promise((res) => {
  srv = spawn(process.execPath, [path.join(__dirname, process.env.SIM ? 'cf-sim.js' : '../server.js')], { env: { ...process.env, PORT: '3999', DATA_DIR: dir, SETUP_TOKEN: 'codigo-de-teste-123' }, stdio: ['ignore', 'pipe', 'inherit'] });
  srv.stdout.once('data', res);
});
before(start);
after(() => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

function session(ip) {
  let cookie = '';
  return async (p, method = 'GET', body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(BASE + '/api' + p, { method, headers: { 'x-app': '1', 'x-forwarded-for': ip, cookie, ...headers }, body: raw ? body : body && JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { s: r.status, ...(await r.json().then((d) => ({ d }))) };
  };
}
const owner = session('1'), manager = session('2'), ana = session('3'), bia = session('4'), anon = session('5');
let day, service, barber, apptId;

test('proprietário só nasce com o código do servidor, e é único', async () => {
  assert.equal((await anon('/setup', 'POST', { token: 'errado', name: 'x', login: 'x', password: '12345678' })).s, 403);
  assert.equal((await owner('/setup', 'POST', { token: 'codigo-de-teste-123', name: 'Dono', login: 'dono', password: 'senha-forte-1' })).s, 200);
  assert.equal((await anon('/register', 'POST', { name: 'Invasor', phone: '82988887777', password: '12345678', role: 'OWNER' })).s, 200);
  assert.equal((await anon('/admin/managers')).s, 403);
  assert.equal((await session('9')('/login', 'POST', { login: 'dono', password: 'senha-forte-1' })).s, 200);
});
test('cadastro de serviço, profissional e upload real de foto', async () => {
  assert.equal((await owner('/admin/services', 'POST', { name: 'Teste', price: 3500, duration: 60, active: true })).s, 200);
  service = (await owner('/public')).d.services[0].id;
  assert.equal((await owner('/admin/barbers', 'POST', { name: 'Barbeiro', services: [service], active: true })).s, 200);
  barber = (await owner('/public')).d.barbers[0].id;
  const jpg = fs.readFileSync(path.join(__dirname, '..', 'public/img/logo.jpg'));
  const up = await owner('/admin/upload', 'POST', jpg);
  assert.equal(up.s, 200);
  assert.equal((await owner('/admin/media', 'POST', { url: up.d.url, type: up.d.type, category: 'cortes' })).s, 200);
  assert.equal((await fetch(BASE + up.d.url, { headers: { range: 'bytes=0-9' } })).status, 206);
  assert.equal((await owner('/admin/upload', 'POST', Buffer.from('<script>alert(1)</script> não é imagem'))).s, 400);
  const m = (await owner('/public')).d.gallery.find((x) => x.url === up.d.url);
  assert.equal((await owner('/admin/media/' + m.id, 'DELETE')).s, 200);
  assert.equal((await fetch(BASE + up.d.url)).status, 404);
});
test('cliente cadastra, entra e dois pedidos simultâneos não duplicam horário', async () => {
  assert.equal((await ana('/register', 'POST', { name: 'Ana Silva', phone: '(82) 91111-1111', password: 'senha-da-ana' })).s, 200);
  assert.equal((await session('8')('/login', 'POST', { login: '82911111111', password: 'senha-da-ana' })).s, 200);
  assert.equal((await bia('/register', 'POST', { name: 'Bia Souza', phone: '82922222222', password: 'senha-da-bia' })).s, 200);
  const days = (await ana(`/availability?service=${service}`)).d.days;
  assert.ok(days.every((d) => new Date(d + 'T12:00Z').getUTCDay() !== 0), 'domingo fechado');
  day = days[1];
  const time = (await ana(`/availability?service=${service}&date=${day}`)).d.slots[0].min;
  const body = { service, barber, date: day, time };
  const r = await Promise.all([ana('/my/appointments', 'POST', body), bia('/my/appointments', 'POST', body)]);
  assert.deepEqual(r.map((x) => x.s).sort(), [200, 409]);
  assert.equal((await ana('/my/appointments', 'POST', { ...body, time: time + 30 })).s, 409, 'sobreposição pela duração');
});
test('cada cliente vê só o que é seu', async () => {
  const a = (await ana('/my')).d.appointments, b = (await bia('/my')).d.appointments;
  assert.equal(a.length + b.length, 1);
  const [mine, other] = a.length ? [a[0], bia] : [b[0], ana];
  apptId = mine.id;
  assert.equal((await other(`/my/appointments/${apptId}/cancel`, 'POST', {})).s, 404);
  assert.equal((await other(`/availability?service=${service}&ignore=${apptId}`)).s, 403);
  assert.equal((await other('/admin/appointments')).s, 403);
  assert.equal((await session('7')('/my')).s, 401);
});
test('gerente: permissões aplicadas no backend e revogáveis', async () => {
  await owner('/admin/managers', 'POST', { name: 'G', login: 'gerente', password: 'senha-gerente', permissions: ['appointments.view', 'appointments.confirm'] });
  assert.equal((await manager('/login', 'POST', { login: 'gerente', password: 'senha-gerente' })).s, 200);
  assert.equal((await manager('/admin/appointments')).s, 200);
  for (const [p, m] of [['/admin/finance'], ['/admin/managers'], ['/admin/clients'], ['/admin/services', 'POST'], ['/admin/settings', 'PUT'], [`/admin/appointments/${apptId}/status`, 'POST']])
    assert.equal((await manager(p, m || 'GET', m ? { status: 'cancelled', name: 'x' } : undefined)).s, 403, p);
  const d = (await manager('/admin/dashboard')).d;
  assert.equal(d.revenue, undefined);
  assert.equal((await manager(`/admin/appointments/${apptId}/status`, 'POST', { status: 'confirmed' })).s, 200);
  const g = (await owner('/admin/managers')).d.list[0];
  await owner('/admin/managers/' + g.id, 'PUT', { name: 'G', active: false, permissions: [] });
  assert.equal((await manager('/admin/appointments')).s, 401);
});
test('bloqueio, pagamento, avaliação e painel', async () => {
  await owner('/admin/blocks', 'POST', { date: day, start: 0, end: 1439 });
  assert.deepEqual((await ana(`/availability?service=${service}&date=${day}`)).d.slots, []);
  assert.equal((await owner(`/admin/appointments/${apptId}/status`, 'POST', { status: 'completed' })).s, 200);
  assert.equal((await owner('/admin/payments', 'POST', { appointment: apptId, amount: 3500, method: 'Pix' })).s, 200);
  assert.equal((await owner('/admin/payments', 'POST', { appointment: apptId, amount: 3500, method: 'Pix' })).s, 409);
  assert.equal((await owner('/admin/dashboard')).d.revenue.day, 3500);
  const who = (await ana('/my')).d.appointments.length ? ana : bia;
  assert.equal((await who(`/my/appointments/${apptId}/review`, 'POST', { rating: 5, text: 'Ótimo' })).s, 200);
  assert.equal((await anon('/public')).d.reviews.length, 0, 'só aparece após aprovação');
});
test('cancelamento libera o horário; reagendamento funciona', async () => {
  const days = (await ana(`/availability?service=${service}`)).d.days, d2 = days[3];
  const slot = async () => (await ana(`/availability?service=${service}&date=${d2}`)).d.slots;
  const t = (await slot())[0].min;
  const a = (await ana('/my/appointments', 'POST', { service, barber, date: d2, time: t })).d;
  const t2 = (await slot()).at(-1).min;
  assert.equal((await ana(`/my/appointments/${a.id}/reschedule`, 'POST', { date: d2, time: t2 })).s, 200);
  assert.ok((await slot()).some((x) => x.min === t));
  assert.equal((await ana(`/my/appointments/${a.id}/cancel`, 'POST', {})).s, 200);
  assert.ok((await slot()).some((x) => x.min === t2));
});
test('link de senha, CSRF, WhatsApp e persistência após reiniciar', async () => {
  const c = (await owner('/admin/clients')).d.find((x) => x.name === 'Bia Souza');
  const token = (await owner(`/admin/clients/${c.id}/reset`, 'POST', {})).d.path.split('=')[1];
  assert.equal((await anon('/reset', 'POST', { token, password: 'nova-senha-123' })).s, 200);
  assert.equal((await anon('/reset', 'POST', { token, password: 'outra-senha-123' })).s, 400);
  assert.equal((await fetch(BASE + '/api/logout', { method: 'POST' })).status, 403);
  assert.equal((await anon('/public')).d.settings.whatsapp, '5582991149192');
  srv.kill(); await new Promise((r) => srv.once('exit', r)); await start();
  assert.equal((await owner('/public')).d.services[0].name, 'Teste');
  assert.equal((await owner('/public')).d.me.role, 'OWNER');
});
