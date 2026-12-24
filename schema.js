module.exports.SCHEMA = `
-- usuários + perfis: role define OWNER, MANAGER (gerentes) e CUSTOMER
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK(role IN('OWNER','MANAGER','CUSTOMER')),
  name TEXT NOT NULL, login TEXT UNIQUE, pass TEXT, permissions TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS one_owner ON users(role) WHERE role='OWNER';
CREATE TABLE IF NOT EXISTS clients(
  id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL, phone TEXT NOT NULL, whatsapp TEXT, notes TEXT DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS resets(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS services(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', price INTEGER NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 480), image TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS barbers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, bio TEXT DEFAULT '', photo TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  hours TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS barber_services(
  barber_id INTEGER REFERENCES barbers(id) ON DELETE CASCADE, service_id INTEGER REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY(barber_id,service_id));
CREATE TABLE IF NOT EXISTS business_hours(weekday INTEGER PRIMARY KEY, open INTEGER, close INTEGER, break_start INTEGER, break_end INTEGER);
CREATE TABLE IF NOT EXISTS blocks(id INTEGER PRIMARY KEY, date TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
  barber_id INTEGER REFERENCES barbers(id) ON DELETE CASCADE, reason TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS appointments(
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), service_id INTEGER NOT NULL REFERENCES services(id),
  barber_id INTEGER NOT NULL REFERENCES barbers(id), date TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL CHECK(end>start),
  price INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN('pending','confirmed','completed','cancelled','no_show')),
  notes TEXT DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS appt_day ON appointments(barber_id,date);
-- o próprio banco impede dois clientes no mesmo horário do mesmo profissional
CREATE TRIGGER IF NOT EXISTS no_overlap_ins BEFORE INSERT ON appointments WHEN NEW.status!='cancelled'
BEGIN SELECT RAISE(ABORT,'CONFLICT') WHERE EXISTS(SELECT 1 FROM appointments a WHERE a.barber_id=NEW.barber_id AND a.date=NEW.date
  AND a.status!='cancelled' AND NEW.start<a.end AND a.start<NEW.end); END;
CREATE TRIGGER IF NOT EXISTS no_overlap_upd BEFORE UPDATE OF date,start,end,barber_id,status ON appointments WHEN NEW.status!='cancelled'
BEGIN SELECT RAISE(ABORT,'CONFLICT') WHERE EXISTS(SELECT 1 FROM appointments a WHERE a.id!=NEW.id AND a.barber_id=NEW.barber_id AND a.date=NEW.date
  AND a.status!='cancelled' AND NEW.start<a.end AND a.start<NEW.end); END;
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, appointment_id INTEGER UNIQUE REFERENCES appointments(id),
  description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), method TEXT NOT NULL, date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY, description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, appointment_id INTEGER UNIQUE NOT NULL REFERENCES appointments(id),
  client_id INTEGER NOT NULL REFERENCES clients(id), rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), text TEXT DEFAULT '',
  approved INTEGER NOT NULL DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS media(id INTEGER PRIMARY KEY, url TEXT NOT NULL, type TEXT NOT NULL, category TEXT NOT NULL,
  caption TEXT DEFAULT '', position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

module.exports.seed = ({ one, run, tx }) => {
// Carga inicial (só na primeira execução)
if (!one('SELECT 1 FROM settings LIMIT 1')) tx(() => {
  const defaults = {
    name: 'Barbearia Oliveira', logo: '/img/logo.jpg', whatsapp: '5582991149192', phone: '(82) 99114-9192',
    address: '', instagram: '', facebook: '', tiktok: '',
    headline: 'Seu estilo merece tratamento de coroa.',
    subheadline: 'Corte e barba com hora marcada. Escolha o serviço, o profissional e o horário em poucos toques.',
    about: '', differentials: 'Hora marcada\nAtendimento personalizado\nAcabamento detalhado',
    hero: '/img/logo.jpg', video: '',
    slot_step: '30', min_advance: '60', max_days: '45', cancel_hours: '3', auto_confirm: '0'
  };
  for (const [k, v] of Object.entries(defaults)) run('INSERT INTO settings VALUES(?,?)', k, v);
  // Horário e serviços são sugestões: o proprietário revisa antes de publicar (serviços começam desativados)
  for (let d = 1; d <= 6; d++) run('INSERT INTO business_hours VALUES(?,?,?,?,?)', d, 540, 1140, 720, 780);
  for (const [n, m] of [['Corte', 40], ['Barba', 30], ['Corte + Barba', 60]])
    run('INSERT INTO services(name,duration,active) VALUES(?,?,0)', n, m);
});

};
