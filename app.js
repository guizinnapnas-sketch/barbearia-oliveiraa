// Regras, permissões e rotas da API (usado pelo Node e pela Cloudflare)
const crypto = require('node:crypto');
const { q, one, run, tx, files } = require('./db');
const config = { setupToken: process.env.SETUP_TOKEN, maxUpload: 60e6 };

const PERMS = ['appointments.view', 'appointments.confirm', 'appointments.cancel', 'appointments.edit', 'clients',
  'schedule', 'barbers.view', 'operations', 'content', 'reviews', 'finance', 'password.reset'];
const DEFAULT_MANAGER = ['appointments.view', 'appointments.confirm', 'appointments.cancel', 'clients', 'schedule', 'barbers.view', 'operations'];
const TZ = 'America/Maceio';

class Err extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new Err(status, msg); };

// ---------- validação ----------
const str = (v, label, max = 120, required = true) => {
  v = String(v ?? '').trim();
  if (required && !v) fail(400, `Informe: ${label}.`);
  if (v.length > max) fail(400, `${label}: máximo de ${max} caracteres.`);
  return v;
};
const int = (v, label, min = 0, max = 1e9) => {
  const n = Number(v);
  if (v === '' || v == null || !Number.isInteger(n) || n < min || n > max) fail(400, `${label} inválido.`);
  return n;
};
const date = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || new Date(v + 'T12:00Z').toISOString().slice(0, 10) !== v) fail(400, 'Data inválida.');
  return v;
};
const phone = (v) => {
  const d = String(v || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length < 10 || d.length > 11) fail(400, 'Telefone inválido. Use DDD + número.');
  return d;
};
const password = (v) => { if (typeof v !== 'string' || v.length < 8 || v.length > 100) fail(400, 'A senha precisa ter pelo menos 8 caracteres.'); return v; };

// ---------- senhas e sessões ----------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function hash(pw) { const salt = crypto.randomBytes(16); return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex'); }
function check(pw, stored) {
  if (!stored) return false;
  const [s, h] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex'));
}
function newSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE expires<?', Date.now());
  run('INSERT INTO sessions VALUES(?,?,?)', sha(token), userId, Date.now() + 14 * 864e5);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600${secure}`);
}
const sid = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
function currentUser(req) {
  const t = sid(req);
  if (!t) return null;
  const u = one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', sha(t), Date.now());
  if (u) u.permissions = JSON.parse(u.permissions);
  return u || null;
}
const can = (u, p) => u?.role === 'OWNER' || (u?.role === 'MANAGER' && u.permissions.includes(p));
const attempts = new Map();
function limit(key, max = 8) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 9e5);
  if (list.length >= max) fail(429, 'Muitas tentativas. Aguarde alguns minutos.');
  list.push(now); attempts.set(key, list);
}

// ---------- agenda ----------
const settings = () => Object.fromEntries(q('SELECT key,value FROM settings').map((r) => [r.key, r.value]));
function now() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
const dayNum = (d) => Date.parse(d + 'T00:00Z') / 864e5;
const addDays = (d, n) => new Date((dayNum(d) + n) * 864e5).toISOString().slice(0, 10);
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const br = (d) => d.split('-').reverse().join('/');

// Horários livres de um profissional num dia. staff=true ignora antecedência mínima e janela máxima
function slots(serviceId, barberId, day, { ignore = 0, staff = false } = {}) {
  const s = one('SELECT * FROM services WHERE id=? AND active=1', serviceId);
  const b = one('SELECT * FROM barbers WHERE id=? AND active=1', barberId);
  if (!s || !b) return [];
  if (!one('SELECT 1 FROM barber_services WHERE barber_id=? AND service_id=?', barberId, serviceId)) return [];
  const cfg = settings(), t = now(), ahead = dayNum(day) - dayNum(t.date);
  if (!staff && (ahead < 0 || ahead > +cfg.max_days)) return [];
  const wd = new Date(day + 'T12:00Z').getUTCDay();
  const shop = one('SELECT * FROM business_hours WHERE weekday=?', wd);
  if (!shop) return [];
  let { open, close } = shop;
  if (b.hours) {
    const own = JSON.parse(b.hours)[wd];
    if (own === null) return [];
    if (own) { open = Math.max(open, own[0]); close = Math.min(close, own[1]); }
  }
  const busy = q("SELECT start,end FROM appointments WHERE barber_id=? AND date=? AND status!='cancelled' AND id!=?", barberId, day, ignore)
    .concat(q('SELECT start,end FROM blocks WHERE date=? AND (barber_id IS NULL OR barber_id=?)', day, barberId));
  if (shop.break_start != null && shop.break_end != null) busy.push({ start: shop.break_start, end: shop.break_end });
  const earliest = staff ? -1 : t.min + +cfg.min_advance - ahead * 1440;
  const out = [];
  for (let m = open; m + s.duration <= close; m += +cfg.slot_step)
    if (m >= earliest && !busy.some((x) => m < x.end && x.start < m + s.duration)) out.push(m);
  return out;
}

const APPT = `SELECT a.*, c.name client, c.phone, c.whatsapp, c.user_id, s.name service, b.name barber
  FROM appointments a JOIN clients c ON c.id=a.client_id JOIN services s ON s.id=a.service_id JOIN barbers b ON b.id=a.barber_id`;
const view = (a) => a && { ...a, time: hhmm(a.start) };
function notify(appointmentId, what) {
  const a = one(APPT + ' WHERE a.id=?', appointmentId);
  if (a.user_id) run('INSERT INTO notifications(user_id,text) VALUES(?,?)', a.user_id, `${what}: ${a.service} com ${a.barber} em ${br(a.date)} às ${hhmm(a.start)}.`);
}

// Cria ou remarca dentro de uma transação: a checagem e a gravação são atômicas
function book({ clientId, serviceId, barberId, day, time, notes, status, id, staff }) {
  return tx(() => {
    const s = one('SELECT * FROM services WHERE id=? AND active=1', serviceId) || fail(400, 'Serviço indisponível.');
    const candidates = barberId ? [barberId] : q('SELECT id FROM barbers WHERE active=1 ORDER BY id').map((r) => r.id);
    const barber = candidates.find((b) => slots(serviceId, b, day, { ignore: id, staff }).includes(time));
    if (!barber) fail(409, 'Esse horário não está mais disponível. Escolha outro.');
    if (id) {
      const old = one('SELECT * FROM appointments WHERE id=?', id);
      const price = old.service_id === serviceId ? old.price : s.price;
      run('UPDATE appointments SET service_id=?,barber_id=?,date=?,start=?,end=?,price=?,status=? WHERE id=?', serviceId, barber, day, time, time + s.duration, price, status, id);
      return id;
    }
    return Number(run('INSERT INTO appointments(client_id,service_id,barber_id,date,start,end,price,status,notes) VALUES(?,?,?,?,?,?,?,?,?)',
      clientId, serviceId, barber, day, time, time + s.duration, s.price, status, notes || '').lastInsertRowid);
  });
}

// ---------- rotas ----------
const routes = [];
const route = (method, pattern, guard, fn) =>
  routes.push({ method, re: new RegExp('^/api' + pattern.replace(/:id/g, '(\\d+)') + '$'), guard, fn });
const ANY = null, USER = 'user', CUSTOMER = 'customer', STAFF = 'staff', OWNER = 'owner';
const me = (u) => u && { id: u.id, name: u.name, role: u.role, login: u.login, permissions: u.permissions };
const clientOf = (u) => one('SELECT * FROM clients WHERE user_id=?', u.id);

route('GET', '/public', ANY, ({ user }) => {
  const all = settings();
  const { slot_step, min_advance, auto_confirm, ...pub } = all;
  return {
    settings: pub, today: now().date, me: me(user),
    needsSetup: !one("SELECT 1 FROM users WHERE role='OWNER'"),
    services: q('SELECT id,name,description,price,duration,image FROM services WHERE active=1'),
    barbers: q('SELECT id,name,bio,photo FROM barbers WHERE active=1').map((b) => ({ ...b, services: q('SELECT service_id id FROM barber_services WHERE barber_id=?', b.id).map((r) => r.id) })),
    hours: q('SELECT * FROM business_hours ORDER BY weekday'),
    gallery: q('SELECT * FROM media ORDER BY position,id'),
    reviews: q('SELECT r.rating,r.text,c.name FROM reviews r JOIN clients c ON c.id=r.client_id WHERE approved=1 ORDER BY r.id DESC LIMIT 12')
      .map((r) => ({ ...r, name: r.name.split(' ')[0] }))
  };
});

route('GET', '/availability', ANY, ({ query, user }) => {
  const service = int(query.service, 'Serviço'), barber = int(query.barber || 0, 'Profissional');
  const ignore = int(query.ignore || 0, 'Agendamento');
  if (ignore && !can(user, 'appointments.edit')) {
    const c = user && clientOf(user);
    if (!c || !one('SELECT 1 FROM appointments WHERE id=? AND client_id=?', ignore, c.id)) fail(403, 'Acesso negado.');
  }
  const staff = can(user, 'appointments.edit');
  const ids = barber ? [barber] : q('SELECT id FROM barbers WHERE active=1').map((r) => r.id);
  const free = (d) => [...new Set(ids.flatMap((b) => slots(service, b, d, { ignore, staff })))].sort((a, b) => a - b);
  if (query.date) return { slots: free(date(query.date)).map((m) => ({ min: m, time: hhmm(m) })) };
  const t = now().date, days = [];
  for (let i = 0; i <= +settings().max_days; i++) { const d = addDays(t, i); if (free(d).length) days.push(d); }
  return { days };
});

// ----- autenticação -----
route('POST', '/setup', ANY, ({ body, req, res }) => {
  limit('setup:' + req.ip);
  const key = config.setupToken;
  if (!key || key.length < 12) fail(403, 'Defina a variável SETUP_TOKEN (12+ caracteres) no servidor.');
  if (sha(String(body.token || '')) !== sha(key)) fail(403, 'Código de instalação incorreto.');
  const name = str(body.name, 'Nome'), login = str(body.login, 'Login', 60).toLowerCase(), pw = hash(password(body.password));
  const owner = one("SELECT id FROM users WHERE role='OWNER'");
  // com o código do servidor o proprietário também recupera a própria senha
  if (owner) {
    run('UPDATE users SET name=?,login=?,pass=? WHERE id=?', name, login, pw, owner.id);
    run('DELETE FROM sessions WHERE user_id=?', owner.id);
    newSession(res, req, owner.id);
  } else newSession(res, req, run("INSERT INTO users(role,name,login,pass) VALUES('OWNER',?,?,?)", name, login, pw).lastInsertRowid);
  return { ok: true };
});
route('POST', '/register', ANY, ({ body, req, res }) => {
  limit('reg:' + req.ip, 10);
  const name = str(body.name, 'Nome completo'), tel = phone(body.phone), wa = body.whatsapp ? phone(body.whatsapp) : tel;
  const pw = hash(password(body.password));
  if (one('SELECT 1 FROM users WHERE login=?', tel)) fail(409, 'Este telefone já tem conta. Entre ou recupere a senha.');
  const id = tx(() => {
    const uid = run("INSERT INTO users(role,name,login,pass) VALUES('CUSTOMER',?,?,?)", name, tel, pw).lastInsertRowid;
    // fichas criadas no balcão NÃO são vinculadas só pelo telefone (evita que terceiros vejam o histórico)
    run('INSERT INTO clients(user_id,name,phone,whatsapp) VALUES(?,?,?,?)', uid, name, tel, wa);
    return uid;
  });
  newSession(res, req, id);
  return { ok: true };
});
route('POST', '/login', ANY, ({ body, req, res }) => {
  let login = str(body.login, 'Telefone ou login', 60).toLowerCase();
  if (/^[\d\s()+-]+$/.test(login)) login = phone(login);
  limit('login:' + req.ip, 20); limit('login:' + login);
  const u = one('SELECT * FROM users WHERE login=? AND active=1', login);
  if (!u || !check(body.password, u.pass)) fail(401, 'Login ou senha incorretos.');
  attempts.delete('login:' + login);
  newSession(res, req, u.id);
  return { role: u.role };
});
route('POST', '/logout', ANY, ({ req, res }) => {
  if (sid(req)) run('DELETE FROM sessions WHERE token=?', sha(sid(req)));
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
  return { ok: true };
});
route('POST', '/reset', ANY, ({ body, req }) => {
  limit('reset:' + req.ip);
  const r = one('SELECT * FROM resets WHERE token=? AND expires>?', sha(String(body.token || '')), Date.now()) || fail(400, 'Link inválido ou expirado.');
  run('UPDATE users SET pass=? WHERE id=?', hash(password(body.password)), r.user_id);
  run('DELETE FROM resets WHERE user_id=?', r.user_id);
  run('DELETE FROM sessions WHERE user_id=?', r.user_id);
  return { ok: true };
});

// ----- área do cliente (sempre filtrada pelo usuário da sessão) -----
route('GET', '/my', CUSTOMER, ({ user }) => {
  const c = clientOf(user);
  return {
    profile: { name: c.name, phone: c.phone, whatsapp: c.whatsapp },
    appointments: q(APPT + ' WHERE a.client_id=? ORDER BY a.date DESC,a.start DESC', c.id).map(({ user_id, ...a }) => ({
      ...view(a), past: a.date < now().date || (a.date === now().date && a.start <= now().min),
      canChange: changeable(a), reviewed: !!one('SELECT 1 FROM reviews WHERE appointment_id=?', a.id)
    })),
    notifications: q('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30', user.id)
  };
});
function changeable(a) {
  const t = now();
  const left = (dayNum(a.date) - dayNum(t.date)) * 1440 + a.start - t.min;
  return ['pending', 'confirmed'].includes(a.status) && left >= +settings().cancel_hours * 60;
}
const mine = (user, id) => one('SELECT * FROM appointments WHERE id=? AND client_id=?', id, clientOf(user).id) || fail(404, 'Agendamento não encontrado.');
route('PUT', '/my/profile', CUSTOMER, ({ user, body }) => {
  const name = str(body.name, 'Nome'), wa = phone(body.whatsapp);
  run('UPDATE clients SET name=?,whatsapp=? WHERE user_id=?', name, wa, user.id);
  run('UPDATE users SET name=? WHERE id=?', name, user.id);
  if (body.password) {
    if (!check(body.current, user.pass)) fail(400, 'Senha atual incorreta.');
    run('UPDATE users SET pass=? WHERE id=?', hash(password(body.password)), user.id);
  }
  return { ok: true };
});
route('POST', '/my/read', CUSTOMER, ({ user }) => (run('UPDATE notifications SET read=1 WHERE user_id=?', user.id), { ok: true }));
route('POST', '/my/appointments', CUSTOMER, ({ user, body }) => {
  const c = clientOf(user);
  if (one("SELECT COUNT(*) n FROM appointments WHERE client_id=? AND status IN('pending','confirmed') AND date>=?", c.id, now().date).n >= 4)
    fail(400, 'Você já tem 4 horários em aberto. Cancele um ou fale com a barbearia.');
  const id = book({
    clientId: c.id, serviceId: int(body.service, 'Serviço'), barberId: int(body.barber || 0, 'Profissional'), day: date(body.date),
    time: int(body.time, 'Horário', 0, 1439), notes: str(body.notes, 'Observações', 500, false), status: settings().auto_confirm === '1' ? 'confirmed' : 'pending'
  });
  notify(id, 'Agendamento registrado');
  return view(one(APPT + ' WHERE a.id=?', id));
});
route('POST', '/my/appointments/:id/cancel', CUSTOMER, ({ user, params }) => {
  if (!changeable(mine(user, params[0]))) fail(400, 'O prazo para cancelar já passou. Fale com a barbearia.');
  run("UPDATE appointments SET status='cancelled' WHERE id=?", params[0]);
  notify(params[0], 'Agendamento cancelado');
  return { ok: true };
});
route('POST', '/my/appointments/:id/reschedule', CUSTOMER, ({ user, params, body }) => {
  const a = mine(user, params[0]);
  if (!changeable(a)) fail(400, 'O prazo para reagendar já passou. Fale com a barbearia.');
  book({ id: a.id, serviceId: a.service_id, barberId: int(body.barber || a.barber_id, 'Profissional'), day: date(body.date), time: int(body.time, 'Horário', 0, 1439), status: settings().auto_confirm === '1' ? 'confirmed' : 'pending' });
  notify(a.id, 'Agendamento remarcado');
  return view(one(APPT + ' WHERE a.id=?', a.id));
});
route('POST', '/my/appointments/:id/review', CUSTOMER, ({ user, params, body }) => {
  const a = mine(user, params[0]);
  if (a.status !== 'completed') fail(400, 'Só é possível avaliar atendimentos concluídos.');
  if (one('SELECT 1 FROM reviews WHERE appointment_id=?', a.id)) fail(409, 'Você já avaliou este atendimento.');
  run('INSERT INTO reviews(appointment_id,client_id,rating,text) VALUES(?,?,?,?)', a.id, a.client_id, int(body.rating, 'Nota', 1, 5), str(body.text, 'Comentário', 500, false));
  return { ok: true };
});

// ----- painel: agendamentos -----
route('GET', '/admin/appointments', 'appointments.view', ({ query }) => {
  const where = ['1=1'], p = [];
  for (const [k, sql] of [['from', 'a.date>=?'], ['to', 'a.date<=?'], ['barber', 'a.barber_id=?'], ['service', 'a.service_id=?'], ['status', 'a.status=?'], ['client', 'a.client_id=?']])
    if (query[k]) { where.push(sql); p.push(query[k]); }
  return q(`${APPT} WHERE ${where.join(' AND ')} ORDER BY a.date DESC,a.start LIMIT 500`, ...p)
    .map((a) => ({ ...view(a), paid: !!one('SELECT 1 FROM payments WHERE appointment_id=?', a.id) }));
});
route('POST', '/admin/appointments', 'appointments.edit', ({ body }) => {
  const clientId = int(body.client, 'Cliente', 1);
  if (!one('SELECT 1 FROM clients WHERE id=?', clientId)) fail(400, 'Cliente não encontrado.');
  const id = book({ clientId, serviceId: int(body.service, 'Serviço'), barberId: int(body.barber || 0, 'Profissional'), day: date(body.date), time: int(body.time, 'Horário', 0, 1439), notes: str(body.notes, 'Observações', 500, false), status: 'confirmed', staff: true });
  notify(id, 'Agendamento confirmado');
  return { id };
});
route('PUT', '/admin/appointments/:id', 'appointments.edit', ({ params, body }) => {
  const a = one('SELECT * FROM appointments WHERE id=?', params[0]) || fail(404, 'Não encontrado.');
  if (!['pending', 'confirmed'].includes(a.status)) fail(400, 'Só é possível alterar agendamentos em aberto.');
  book({ id: a.id, serviceId: int(body.service || a.service_id, 'Serviço'), barberId: int(body.barber || a.barber_id, 'Profissional'), day: date(body.date), time: int(body.time, 'Horário', 0, 1439), status: a.status, staff: true });
  notify(a.id, 'Seu horário foi alterado');
  return { ok: true };
});
route('POST', '/admin/appointments/:id/status', STAFF, ({ user, params, body }) => {
  const rule = { confirmed: ['appointments.confirm', 'Agendamento confirmado'], completed: ['appointments.confirm', 'Atendimento concluído'], no_show: ['appointments.confirm', 'Ausência registrada'], cancelled: ['appointments.cancel', 'Agendamento cancelado'] };
  if (!Object.hasOwn(rule, body.status)) fail(400, 'Status inválido.');
  if (!can(user, rule[body.status][0])) fail(403, 'Sem permissão.');
  const a = one('SELECT * FROM appointments WHERE id=?', params[0]) || fail(404, 'Não encontrado.');
  if (!['pending', 'confirmed'].includes(a.status)) fail(400, 'Este agendamento já foi encerrado.');
  run('UPDATE appointments SET status=? WHERE id=?', body.status, a.id);
  notify(a.id, rule[body.status][1]);
  return { ok: true };
});

// ----- painel: clientes -----
route('GET', '/admin/clients', 'clients', () => q(`SELECT c.id,c.name,c.phone,c.whatsapp,c.notes,c.user_id IS NOT NULL account,
  (SELECT COUNT(*) FROM appointments a WHERE a.client_id=c.id) visits FROM clients c ORDER BY c.name`));
route('GET', '/admin/clients/:id', 'clients', ({ params }) => q(APPT + ' WHERE a.client_id=? ORDER BY a.date DESC', params[0]).map(view));
const clientData = (b) => [str(b.name, 'Nome'), phone(b.phone), b.whatsapp ? phone(b.whatsapp) : phone(b.phone), str(b.notes, 'Observações', 1000, false)];
route('POST', '/admin/clients', 'clients', ({ body }) => ({ id: Number(run('INSERT INTO clients(name,phone,whatsapp,notes) VALUES(?,?,?,?)', ...clientData(body)).lastInsertRowid) }));
route('PUT', '/admin/clients/:id', 'clients', ({ params, body }) => (run('UPDATE clients SET name=?,phone=?,whatsapp=?,notes=? WHERE id=?', ...clientData(body), params[0]), { ok: true }));
// link de recuperação de senha / ativação de conta, enviado pela equipe no WhatsApp
function resetLink(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  run('DELETE FROM resets WHERE user_id=?', userId);
  run('INSERT INTO resets VALUES(?,?,?)', sha(token), userId, Date.now() + 36e5);
  return { path: '/?reset=' + token };
}
route('POST', '/admin/clients/:id/reset', 'password.reset', ({ params }) => {
  const c = one('SELECT * FROM clients WHERE id=?', params[0]) || fail(404, 'Cliente não encontrado.');
  let uid = c.user_id;
  if (!uid) {
    if (one('SELECT 1 FROM users WHERE login=?', c.phone)) fail(409, 'Esse telefone já pertence a outra conta.');
    uid = Number(run("INSERT INTO users(role,name,login) VALUES('CUSTOMER',?,?)", c.name, c.phone).lastInsertRowid);
    run('UPDATE clients SET user_id=? WHERE id=?', uid, c.id);
  }
  return { ...resetLink(uid), whatsapp: c.whatsapp || c.phone };
});

// ----- painel: serviços, profissionais, horários -----
route('GET', '/admin/catalog', STAFF, ({ user }) => ({
  today: now().date,
  services: q('SELECT * FROM services'),
  barbers: q('SELECT * FROM barbers').map((b) => ({ ...b, services: q('SELECT service_id id FROM barber_services WHERE barber_id=?', b.id).map((r) => r.id) })),
  hours: q('SELECT * FROM business_hours ORDER BY weekday'),
  blocks: q('SELECT k.*,b.name barber FROM blocks k LEFT JOIN barbers b ON b.id=k.barber_id WHERE date>=? ORDER BY date,start', now().date),
  media: q('SELECT * FROM media ORDER BY position,id'),
  settings: can(user, 'content') || can(user, 'operations') ? settings() : undefined
}));
const image = (v) => { v = String(v || ''); if (v && !/^\/(img|uploads)\/[\w.-]+$/.test(v)) fail(400, 'Arquivo inválido.'); return v; };
function saveService(id, b) {
  const d = [str(b.name, 'Nome'), str(b.description, 'Descrição', 400, false), int(b.price, 'Preço'), int(b.duration, 'Duração', 5, 480), image(b.image), b.active ? 1 : 0];
  if (d[5] && d[2] <= 0) fail(400, 'Defina o preço antes de ativar o serviço.');
  if (id) run('UPDATE services SET name=?,description=?,price=?,duration=?,image=?,active=? WHERE id=?', ...d, id);
  else {
    id = run('INSERT INTO services(name,description,price,duration,image,active) VALUES(?,?,?,?,?,?)', ...d).lastInsertRowid;
    run('INSERT INTO barber_services SELECT id,? FROM barbers', id);
  }
  return { ok: true };
}
route('POST', '/admin/services', OWNER, ({ body }) => saveService(0, body));
route('PUT', '/admin/services/:id', OWNER, ({ params, body }) => saveService(params[0], body));
function saveBarber(id, b) {
  const hours = {};
  for (let d = 0; d < 7; d++) {
    const h = b.hours?.[d];
    if (h === null) hours[d] = null; else if (h) hours[d] = [int(h[0], 'Entrada', 0, 1439), int(h[1], 'Saída', 1, 1440)];
  }
  const d = [str(b.name, 'Nome'), str(b.bio, 'Apresentação', 300, false), image(b.photo), b.active ? 1 : 0, JSON.stringify(hours)];
  return tx(() => {
    if (id) run('UPDATE barbers SET name=?,bio=?,photo=?,active=?,hours=? WHERE id=?', ...d, id);
    else id = run('INSERT INTO barbers(name,bio,photo,active,hours) VALUES(?,?,?,?,?)', ...d).lastInsertRowid;
    run('DELETE FROM barber_services WHERE barber_id=?', id);
    for (const s of b.services || []) run('INSERT INTO barber_services VALUES(?,?)', id, int(s, 'Serviço'));
    return { ok: true };
  });
}
route('POST', '/admin/barbers', OWNER, ({ body }) => saveBarber(0, body));
route('PUT', '/admin/barbers/:id', OWNER, ({ params, body }) => saveBarber(params[0], body));
route('PUT', '/admin/hours', 'schedule', ({ body }) => tx(() => {
  run('DELETE FROM business_hours');
  for (const h of body.hours || []) {
    const open = int(h.open, 'Abertura', 0, 1439), close = int(h.close, 'Fechamento', open + 1, 1440);
    const bs = h.break_start == null ? null : int(h.break_start, 'Intervalo', 0, 1440), be = bs == null ? null : int(h.break_end, 'Fim do intervalo', bs, 1440);
    run('INSERT INTO business_hours VALUES(?,?,?,?,?)', int(h.weekday, 'Dia', 0, 6), open, close, bs, be);
  }
  return { ok: true };
}));
route('POST', '/admin/blocks', 'schedule', ({ body }) => {
  const start = int(body.start, 'Início', 0, 1439), end = int(body.end, 'Fim', start + 1, 1440), day = date(body.date), b = body.barber ? int(body.barber, 'Profissional', 1) : null;
  const hit = one("SELECT COUNT(*) n FROM appointments WHERE date=? AND status IN('pending','confirmed') AND start<? AND end>? AND (? IS NULL OR barber_id=?)", day, end, start, b, b).n;
  run('INSERT INTO blocks(date,start,end,barber_id,reason) VALUES(?,?,?,?,?)', day, start, end, b, str(body.reason, 'Motivo', 120, false));
  return { existing: hit };
});
route('DELETE', '/admin/blocks/:id', 'schedule', ({ params }) => (run('DELETE FROM blocks WHERE id=?', params[0]), { ok: true }));

// ----- painel: conteúdo, avaliações, configurações -----
const TYPES = [
  ['jpg', 'image', (b) => b[0] === 0xff && b[1] === 0xd8], ['png', 'image', (b) => b.subarray(1, 4).toString() === 'PNG'],
  ['webp', 'image', (b) => b.subarray(8, 12).toString() === 'WEBP'],
  ['mp4', 'video', (b) => b.subarray(4, 8).toString() === 'ftyp' && !/heic|heif|mif1/.test(b.subarray(8, 12).toString())],
  ['webm', 'video', (b) => b.readUInt32BE(0) === 0x1a45dfa3]
];
route('POST', '/admin/upload', 'content', ({ raw }) => {
  const t = raw.length > 16 && TYPES.find((x) => x[2](raw));
  if (!t) fail(400, 'Envie JPG, PNG, WEBP, MP4 ou WEBM.');
  if (t[1] === 'image' && raw.length > 10e6) fail(400, 'Imagem acima de 10 MB.');
  const name = crypto.randomBytes(16).toString('hex') + '.' + t[0];
  files.write(name, raw);
  return { url: '/uploads/' + name, type: t[1] };
});
const CATS = ['cortes', 'barba', 'ambiente', 'trabalhos', 'videos'];
const mediaData = (b) => [CATS.includes(b.category) ? b.category : 'cortes', str(b.caption, 'Legenda', 120, false), int(b.position || 0, 'Ordem')];
function removeFile(url) { if (url.startsWith('/uploads/')) files.remove(url.slice(9)); }
route('POST', '/admin/media', 'content', ({ body }) => (run('INSERT INTO media(url,type,category,caption,position) VALUES(?,?,?,?,?)', image(body.url), body.type === 'video' ? 'video' : 'image', ...mediaData(body)), { ok: true }));
route('PUT', '/admin/media/:id', 'content', ({ params, body }) => {
  const m = one('SELECT * FROM media WHERE id=?', params[0]) || fail(404, 'Não encontrado.');
  const url = body.url ? image(body.url) : m.url;
  run('UPDATE media SET url=?,type=?,category=?,caption=?,position=? WHERE id=?', url, body.url ? (body.type === 'video' ? 'video' : 'image') : m.type, ...mediaData(body), m.id);
  if (url !== m.url) removeFile(m.url);
  return { ok: true };
});
route('DELETE', '/admin/media/:id', 'content', ({ params }) => {
  const m = one('SELECT * FROM media WHERE id=?', params[0]) || fail(404, 'Não encontrado.');
  run('DELETE FROM media WHERE id=?', m.id); removeFile(m.url);
  return { ok: true };
});
route('GET', '/admin/reviews', 'reviews', () => q('SELECT r.*,c.name FROM reviews r JOIN clients c ON c.id=r.client_id ORDER BY r.id DESC'));
route('PUT', '/admin/reviews/:id', 'reviews', ({ params, body }) => (run('UPDATE reviews SET approved=? WHERE id=?', body.approved ? 1 : 0, params[0]), { ok: true }));
route('DELETE', '/admin/reviews/:id', 'reviews', ({ params }) => (run('DELETE FROM reviews WHERE id=?', params[0]), { ok: true }));

const TEXT_KEYS = ['headline', 'subheadline', 'about', 'differentials', 'hero', 'video', 'address', 'phone', 'instagram', 'facebook', 'tiktok'];
const OWNER_KEYS = [...TEXT_KEYS, 'name', 'logo', 'whatsapp', 'slot_step', 'min_advance', 'max_days', 'cancel_hours', 'auto_confirm'];
route('PUT', '/admin/settings', STAFF, ({ user, body }) => {
  const allowed = user.role === 'OWNER' ? OWNER_KEYS : [...(can(user, 'content') ? TEXT_KEYS : []), ...(can(user, 'operations') ? ['address', 'phone'] : [])];
  if (!allowed.length) fail(403, 'Sem permissão.');
  return tx(() => {
    for (const [k, v] of Object.entries(body)) {
      if (!allowed.includes(k)) fail(403, 'Campo não permitido: ' + k);
      let value = str(v, k, 3000, ['name', 'logo', 'headline'].includes(k));
      if (['hero', 'video', 'logo'].includes(k)) value = image(value);
      if (['instagram', 'facebook', 'tiktok'].includes(k) && value && !value.startsWith('https://')) fail(400, 'Redes sociais: use o link completo com https://');
      if (k === 'whatsapp' && value) value = '55' + phone(value);
      if (k === 'slot_step') value = String(int(value, 'Intervalo', 5, 120));
      if (['min_advance', 'max_days', 'cancel_hours'].includes(k)) value = String(int(value, k, 0, k === 'max_days' ? 180 : 10080));
      run('UPDATE settings SET value=? WHERE key=?', value, k);
    }
    return { ok: true };
  });
});

// ----- gerentes (somente proprietário) -----
route('GET', '/admin/managers', OWNER, () => ({ perms: PERMS, defaults: DEFAULT_MANAGER, list: q("SELECT id,name,login,active,permissions FROM users WHERE role='MANAGER'").map((u) => ({ ...u, permissions: JSON.parse(u.permissions) })) }));
const permsOf = (b) => JSON.stringify((b.permissions || []).filter((p) => PERMS.includes(p)));
route('POST', '/admin/managers', OWNER, ({ body }) => {
  const login = str(body.login, 'Login', 60).toLowerCase();
  if (!/^[a-z][\w.@-]{2,}$/.test(login)) fail(400, 'Login deve começar com letra e ter 3+ caracteres.');
  if (one('SELECT 1 FROM users WHERE login=?', login)) fail(409, 'Login já existe.');
  run("INSERT INTO users(role,name,login,pass,permissions) VALUES('MANAGER',?,?,?,?)", str(body.name, 'Nome'), login, hash(password(body.password)), permsOf(body));
  return { ok: true };
});
route('PUT', '/admin/managers/:id', OWNER, ({ params, body }) => {
  const u = one("SELECT * FROM users WHERE id=? AND role='MANAGER'", params[0]) || fail(404, 'Gerente não encontrado.');
  run('UPDATE users SET name=?,active=?,permissions=?,pass=? WHERE id=?', str(body.name, 'Nome'), body.active ? 1 : 0, permsOf(body), body.password ? hash(password(body.password)) : u.pass, u.id);
  if (body.password || !body.active) run('DELETE FROM sessions WHERE user_id=?', u.id);
  return { ok: true };
});

// ----- financeiro e painel inicial -----
const sum = (table, from, to) => one(`SELECT COALESCE(SUM(amount),0) v FROM ${table} WHERE date BETWEEN ? AND ?`, from, to).v;
route('GET', '/admin/dashboard', STAFF, ({ user }) => {
  const t = now().date, month = t.slice(0, 8) + '01';
  const week = addDays(t, -((new Date(t + 'T12:00Z').getUTCDay() + 6) % 7));
  const out = {};
  if (can(user, 'appointments.view')) {
    const count = Object.fromEntries(q('SELECT status,COUNT(*) n FROM appointments GROUP BY status').map((r) => [r.status, r.n]));
    out.counts = { total: Object.values(count).reduce((a, b) => a + b, 0), pending: count.pending || 0, confirmed: count.confirmed || 0, cancelled: count.cancelled || 0 };
    out.today = q(APPT + " WHERE a.date=? AND a.status!='cancelled' ORDER BY a.start", t).map(view);
    out.topServices = q("SELECT s.name,COUNT(*) n FROM appointments a JOIN services s ON s.id=a.service_id WHERE a.status!='cancelled' GROUP BY s.id ORDER BY n DESC LIMIT 5");
    out.barbers = q(`SELECT b.name, COUNT(a.id) n, SUM(a.status='completed') done, COALESCE(SUM(CASE WHEN a.status='completed' THEN a.price END),0) value
      FROM barbers b LEFT JOIN appointments a ON a.barber_id=b.id AND a.status!='cancelled' GROUP BY b.id ORDER BY n DESC`);
    if (!can(user, 'finance')) out.barbers.forEach((b) => delete b.value);
  }
  if (can(user, 'clients')) out.clients = one('SELECT COUNT(*) n FROM clients').n;
  if (can(user, 'finance')) {
    out.revenue = { day: sum('payments', t, t), week: sum('payments', week, t), month: sum('payments', month, t), expenses: sum('expenses', month, t) };
    out.chart = Array.from({ length: 14 }, (_, i) => { const d = addDays(t, i - 13); return { date: d, in: sum('payments', d, d), out: sum('expenses', d, d) }; });
  }
  return out;
});
route('GET', '/admin/finance', 'finance', ({ query }) => {
  const t = now().date, from = query.from ? date(query.from) : t.slice(0, 8) + '01', to = query.to ? date(query.to) : t;
  return {
    from, to, income: sum('payments', from, to), expenses: sum('expenses', from, to),
    moves: q(`SELECT id,'payment' kind,description,amount,method,date FROM payments WHERE date BETWEEN ? AND ?
      UNION ALL SELECT id,'expense',description,amount,'',date FROM expenses WHERE date BETWEEN ? AND ? ORDER BY date DESC,id DESC`, from, to, from, to)
  };
});
const METHODS = ['Pix', 'Dinheiro', 'Débito', 'Crédito'];
route('POST', '/admin/payments', 'finance', ({ body }) => {
  const appt = body.appointment ? one(APPT + ' WHERE a.id=?', int(body.appointment, 'Agendamento', 1)) || fail(404, 'Agendamento não encontrado.') : null;
  if (appt?.status === 'cancelled') fail(400, 'Agendamento cancelado.');
  if (appt && one('SELECT 1 FROM payments WHERE appointment_id=?', appt.id)) fail(409, 'Pagamento já registrado.');
  if (!METHODS.includes(body.method)) fail(400, 'Forma de pagamento inválida.');
  run('INSERT INTO payments(appointment_id,description,amount,method,date) VALUES(?,?,?,?,?)', appt?.id ?? null,
    appt ? `${appt.service} — ${appt.client}` : str(body.description, 'Descrição'), int(body.amount, 'Valor', 1), body.method, body.date ? date(body.date) : now().date);
  return { ok: true };
});
route('POST', '/admin/expenses', 'finance', ({ body }) => (run('INSERT INTO expenses(description,amount,date) VALUES(?,?,?)', str(body.description, 'Descrição'), int(body.amount, 'Valor', 1), body.date ? date(body.date) : now().date), { ok: true }));
route('DELETE', '/admin/payments/:id', OWNER, ({ params }) => (run('DELETE FROM payments WHERE id=?', params[0]), { ok: true }));
route('DELETE', '/admin/expenses/:id', OWNER, ({ params }) => (run('DELETE FROM expenses WHERE id=?', params[0]), { ok: true }));

function allowed(user, guard) {
  if (guard === ANY) return true;
  if (!user) fail(401, 'Entre na sua conta.');
  if (guard === USER) return true;
  if (guard === CUSTOMER) return user.role === 'CUSTOMER';
  if (guard === STAFF) return user.role !== 'CUSTOMER';
  if (guard === OWNER) return user.role === 'OWNER';
  return can(user, guard);
}
function findRoute(method, p) {
  for (const r of routes) { const m = r.method === method && r.re.exec(p); if (m) return { r, params: m.slice(1).map(Number) }; }
  return null;
}
module.exports = { config, findRoute, allowed, currentUser, Err, fail };
