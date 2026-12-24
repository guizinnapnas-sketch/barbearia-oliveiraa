'use strict';
let D;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (calm) $$('svg animate').forEach((a) => a.remove());

async function load() {
  D = await api('/public');
  const s = D.settings;
  $$('[data-s]').forEach((el) => { el.textContent = s[el.dataset.s] || ''; el.hidden = !s[el.dataset.s]; });
  $$('[data-logo]').forEach((el) => { el.src = s.logo; });
  $('#heroImg').src = s.hero || '/img/logo.jpg';
  $$('[data-wa]').forEach((a) => { a.hidden = !s.whatsapp; a.href = wa(s.whatsapp, a.dataset.wa); a.target = '_blank'; a.rel = 'noopener'; });
  $('#account').textContent = D.me ? (D.me.role === 'CUSTOMER' ? 'Minha conta' : 'Painel') : 'Entrar';
  $('#diffs').replaceChildren(...s.differentials.split('\n').filter(Boolean).map((t) => h('li', { class: 'card reveal' }, t)));
  $('#team').replaceChildren(...D.barbers.map((b) => h('article', { class: 'card tilt reveal' }, b.photo && h('img', { src: b.photo, alt: b.name, loading: 'lazy' }), h('h3', {}, b.name), b.bio && h('p', {}, b.bio))));
  $('#services').replaceChildren(...(D.services.length ? D.services.map((v) => h('article', { class: 'card glass tilt reveal' },
    v.image && h('img', { src: v.image, alt: v.name, loading: 'lazy' }), h('h3', {}, v.name), v.description && h('p', {}, v.description),
    h('p', { class: 'price' }, money(v.price)), h('small', {}, `Duração aprox. ${v.duration} min`),
    h('button', { class: 'btn small', onclick: () => booking({ service: v.id }) }, 'Agendar'))) : [empty('Os serviços e preços serão publicados em breve. Fale com a gente pelo WhatsApp.')]));

  const video = D.gallery.find((m) => m.url === s.video) || (s.video ? { url: s.video } : D.gallery.find((m) => m.type === 'video'));
  if (video) { const v = $('#video'); v.src = video.url; v.hidden = false; $('#cineImg').hidden = true; new IntersectionObserver(([e]) => e.isIntersecting && !calm ? v.play().catch(() => {}) : v.pause()).observe(v); v.controls = calm; }

  const photos = D.gallery.filter((m) => m.type === 'image');
  $('#strip').replaceChildren(...photos.map((m) => h('img', { src: m.url, alt: '', loading: 'lazy' })));
  const cats = { '': 'Tudo', cortes: 'Cortes', barba: 'Barba', ambiente: 'Ambiente', trabalhos: 'Trabalhos', videos: 'Vídeos' };
  const show = (cat) => {
    const items = D.gallery.filter((m) => !cat || m.category === cat || (cat === 'videos' && m.type === 'video'));
    $('#gallery').replaceChildren(...(items.length ? items.map((m) => h('button', { class: 'shot reveal tilt', 'aria-label': m.caption || 'Ampliar', onclick: () => modal(m.caption || s.name, m.type === 'video' ? h('video', { src: m.url, controls: true, playsInline: true, autoplay: true }) : h('img', { src: m.url, alt: m.caption })) },
      m.type === 'video' ? h('video', { src: m.url + '#t=0.1', muted: true, preload: 'metadata', playsInline: true }) : h('img', { src: m.url, alt: m.caption || 'Trabalho da barbearia', loading: 'lazy' }), m.caption && h('span', {}, m.caption))) : [empty('Nada por aqui ainda.')]));
    $$('#filters button').forEach((b) => b.classList.toggle('on', b.dataset.c === cat));
    observe();
  };
  $('#filters').replaceChildren(...Object.entries(cats).map(([c, l]) => h('button', { 'data-c': c, onclick: () => show(c) }, l)));

  $('#reviews').replaceChildren(...(D.reviews.length ? D.reviews.map((r) => h('blockquote', { class: 'card reveal' }, h('div', { class: 'stars', 'aria-label': r.rating + ' de 5' }, '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating)), h('p', {}, r.text), h('cite', {}, r.name))) : [empty('As primeiras avaliações de clientes atendidos vão aparecer aqui.')]));

  $('#info').replaceChildren(h('h3', {}, s.name), h('p', {}, s.address || 'Endereço em breve.'), s.phone && h('p', {}, h('a', { href: 'tel:+55' + s.phone.replace(/\D/g, '') }, s.phone)),
    s.whatsapp ? h('p', {}, h('a', { href: wa(s.whatsapp, 'Olá!'), target: '_blank', rel: 'noopener' }, 'Chamar no WhatsApp')) : '');
  $('#map').replaceChildren(...(s.address ? [h('iframe', { src: 'https://www.google.com/maps?output=embed&q=' + encodeURIComponent(s.address), title: 'Mapa', loading: 'lazy' })] : []));
  const byDay = new Map(D.hours.map((x) => [x.weekday, x]));
  $('#hours').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((d) => { const x = byDay.get(d); return h('li', {}, h('span', {}, DAYS[d]), h('span', {}, !x ? 'Fechado' : x.break_start != null ? `${hhmm(x.open)}–${hhmm(x.break_start)} · ${hhmm(x.break_end)}–${hhmm(x.close)}` : `${hhmm(x.open)}–${hhmm(x.close)}`)); }));
  const social = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']].filter(([k]) => s[k]);
  $('#social').replaceChildren(...social.map(([k, l]) => h('a', { href: s[k], target: '_blank', rel: 'noopener' }, l)));
  $('#foot').textContent = [s.address, s.phone].filter(Boolean).join(' · ');
  $('#year').textContent = D.today.slice(0, 4);
  show('');
}

// ---------- autenticação ----------
function auth(after, mode = 'login') {
  const d = modal(mode === 'login' ? 'Entrar' : 'Criar conta');
  const done = async () => { d.close(); await load(); after?.(); };
  if (mode === 'login') d.append(form([
    { name: 'login', label: 'Telefone com DDD (equipe: login)', required: true, auto: 'username' },
    { name: 'password', label: 'Senha', type: 'password', required: true, auto: 'current-password' }], 'Entrar',
  async (v) => { const r = await api('/login', 'POST', v); if (r.role !== 'CUSTOMER') location.href = '/admin'; else await done(); }),
  h('button', { class: 'link', onclick: () => { d.close(); auth(after, 'register'); } }, 'Sou novo: criar conta'),
  h('a', { class: 'link', href: wa(D.settings.whatsapp, 'Olá! Esqueci a senha da minha conta no site e preciso de um link para criar outra. Meu telefone é: '), target: '_blank', rel: 'noopener' }, 'Esqueci a senha (pedir link no WhatsApp)'));
  else d.append(form([
    { name: 'name', label: 'Nome completo', required: true, auto: 'name' },
    { name: 'phone', label: 'Telefone com DDD', type: 'tel', required: true, auto: 'tel' },
    { name: 'whatsapp', label: 'WhatsApp (se for diferente)', type: 'tel' },
    { name: 'password', label: 'Crie uma senha (8+ caracteres)', type: 'password', required: true, minlength: 8, auto: 'new-password' }], 'Criar conta',
  async (v) => { await api('/register', 'POST', v); await done(); }),
  h('button', { class: 'link', onclick: () => { d.close(); auth(after); } }, 'Já tenho conta'));
}

// ---------- calendário + horários ----------
function picker(serviceId, barberId, ignore, onPick) {
  const box = h('div', {}, h('p', {}, 'Carregando datas…'));
  const base = `/availability?service=${serviceId}&barber=${barberId || 0}${ignore ? '&ignore=' + ignore : ''}`;
  guard(async () => {
    const free = new Set((await api(base)).days);
    if (!free.size) return box.replaceChildren(empty('Sem horários disponíveis. Fale com a barbearia pelo WhatsApp.'));
    let month = [...free][0].slice(0, 7);
    const cal = h('div'), times = h('div', { class: 'chips times' });
    const draw = () => {
      const [y, m] = month.split('-').map(Number), lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const move = (k) => { month = new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7); draw(); };
      const all = [...free];
      cal.replaceChildren(h('div', { class: 'calh' }, h('button', { type: 'button', disabled: month <= all[0].slice(0, 7), onclick: () => move(-1), 'aria-label': 'Mês anterior' }, '‹'),
        h('b', {}, new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })),
        h('button', { type: 'button', disabled: month >= all.at(-1).slice(0, 7), onclick: () => move(1), 'aria-label': 'Próximo mês' }, '›')),
      h('div', { class: 'cal' }, ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => h('small', {}, x)), Array.from({ length: lead }, () => h('span')),
        Array.from({ length: n }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, '0')}`;
          const b = h('button', { type: 'button', disabled: !free.has(day), 'data-d': day, onclick: guard(async () => {
            $$('.cal button', cal).forEach((x) => x.classList.toggle('on', x === b));
            onPick(null);
            const { slots } = await api(base + '&date=' + day);
            times.replaceChildren(...(slots.length ? slots.map((t) => h('button', { type: 'button', onclick: (ev) => { $$('button', times).forEach((x) => x.classList.toggle('on', x === ev.target)); onPick({ date: day, time: t.min, label: t.time }); } }, t.time)) : [empty('Dia lotado.')]));
          }) }, String(i + 1));
          return b;
        })));
    };
    draw();
    box.replaceChildren(cal, times);
  })();
  return box;
}

function booking(pre = {}) {
  if (D.me && D.me.role !== 'CUSTOMER') { location.href = '/admin'; return; }
  if (!D.services.length || !D.barbers.length) {
    modal('Agendamento', h('p', {}, 'O agendamento online está sendo preparado. Marque pelo WhatsApp:'), h('a', { class: 'btn', href: wa(D.settings.whatsapp, 'Olá! Quero agendar um horário.'), target: '_blank', rel: 'noopener' }, 'AGENDAR PELO WHATSAPP'));
    return;
  }
  const st = { service: pre.service, barber: null, when: null };
  const d = modal('Agendar horário'), body = h('div'); d.append(body);
  const step = (n, title, ...c) => body.replaceChildren(h('p', { class: 'step' }, `Passo ${n} de 4 — ${title}`), ...c.flat().filter(Boolean));
  const option = (label, sub, fn) => h('button', { class: 'option', onclick: fn }, h('b', {}, label), h('span', {}, sub));
  const s1 = () => step(1, 'Serviço', D.services.map((v) => option(v.name, `${money(v.price)} · ${v.duration} min`, () => { st.service = v.id; s2(); })));
  const s2 = () => {
    const list = D.barbers.filter((b) => b.services.includes(st.service));
    step(2, 'Profissional', list.length > 1 && option('Qualquer profissional', 'Mais opções de horário', () => { st.barber = 0; s3(); }),
      list.length ? list.map((b) => option(b.name, b.bio, () => { st.barber = b.id; s3(); })) : empty('Nenhum profissional atende este serviço no momento.'),
      h('button', { class: 'link', onclick: s1 }, '← Voltar'));
  };
  const s3 = () => {
    const next = h('button', { class: 'btn', disabled: true, onclick: () => D.me ? s4() : (d.close(), auth(() => booking({ resume: st }), 'register')) }, 'Continuar');
    st.when = null;
    step(3, 'Data e horário', picker(st.service, st.barber, 0, (w) => { st.when = w; next.disabled = !w; }), h('div', { class: 'row' }, h('button', { class: 'link', onclick: s2 }, '← Voltar'), next));
  };
  const s4 = () => {
    const v = D.services.find((x) => x.id === st.service);
    step(4, 'Confirmar', h('p', { class: 'summary' }, `${v.name} · ${st.barber ? D.barbers.find((b) => b.id === st.barber).name : 'Qualquer profissional'} · ${br(st.when.date)} às ${st.when.label} · ${money(v.price)}`),
      form([{ name: 'notes', label: 'Observações (opcional)', type: 'textarea', max: 500 }], 'CONFIRMAR AGENDAMENTO', async ({ notes }) => {
        let a;
        try { a = await api('/my/appointments', 'POST', { service: st.service, barber: st.barber, date: st.when.date, time: st.when.time, notes }); }
        catch (e) { toast(e.message, true); return s3(); }
        success(d, body, a);
      }), h('button', { class: 'link', onclick: s3 }, '← Voltar'));
  };
  if (pre.resume) { Object.assign(st, pre.resume); if (D.me) return s4(); }
  st.service ? s2() : s1();
}
function success(d, body, a) {
  const msg = `Olá! Agendei pelo site.\nNome: ${a.client}\nServiço: ${a.service}\nBarbeiro: ${a.barber}\nData: ${br(a.date)}\nHorário: ${a.time}\nValor: ${money(a.price)}`;
  body.replaceChildren(h('div', { class: 'ok' }, '✓'), h('h3', {}, a.status === 'confirmed' ? 'Horário confirmado!' : 'Pedido recebido!'),
    h('p', {}, `${a.service} com ${a.barber}, ${br(a.date)} às ${a.time}. ${a.status === 'pending' ? 'A barbearia ainda vai confirmar.' : ''}`),
    h('a', { class: 'btn', href: wa(D.settings.whatsapp, msg), target: '_blank', rel: 'noopener' }, 'ENVIAR CONFIRMAÇÃO PELO WHATSAPP'),
    h('button', { class: 'link', onclick: () => { d.close(); account(); } }, 'Ver meus agendamentos'));
}

// ---------- área do cliente ----------
async function account() {
  const data = await api('/my');
  const d = modal('Minha conta'), tabs = h('div', { class: 'chips' }), body = h('div');
  d.append(tabs, body);
  const refresh = () => { d.close(); account(); };
  const card = (a) => h('div', { class: 'item' }, h('b', {}, `${br(a.date)} · ${a.time}`), h('span', {}, `${a.service} com ${a.barber} · ${money(a.price)}`), h('em', { class: 'tag ' + a.status }, STATUS[a.status]),
    h('div', { class: 'row' },
      a.canChange && h('button', { class: 'btn small ghost', onclick: () => {
        let when = null;
        const save = h('button', { class: 'btn', disabled: true, onclick: guard(async () => { await api(`/my/appointments/${a.id}/reschedule`, 'POST', { date: when.date, time: when.time }); r.close(); toast('Remarcado!'); refresh(); }) }, 'Remarcar');
        const r = modal('Reagendar', picker(a.service_id, a.barber_id, a.id, (w) => { when = w; save.disabled = !w; }), save);
      } }, 'Reagendar'),
      a.canChange && h('button', { class: 'btn small ghost', onclick: guard(async () => { if (await confirmBox('Cancelar este horário?')) { await api(`/my/appointments/${a.id}/cancel`, 'POST', {}); toast('Cancelado.'); refresh(); } }) }, 'Cancelar'),
      a.status === 'completed' && !a.reviewed && h('button', { class: 'btn small', onclick: () => { const r = modal('Avaliar atendimento', form([{ name: 'rating', label: 'Nota', type: 'select', options: [5, 4, 3, 2, 1].map((n) => [n, '★'.repeat(n)]) }, { name: 'text', label: 'Comentário', type: 'textarea', max: 500 }], 'Enviar', async (v) => { await api(`/my/appointments/${a.id}/review`, 'POST', v); r.close(); toast('Obrigado pela avaliação!'); refresh(); })); } }, 'Avaliar')));
  const open = data.appointments.filter((a) => ['pending', 'confirmed'].includes(a.status) && !a.past).reverse();
  const views = {
    'Próximos': () => open.length ? open.map(card) : [empty('Nenhum horário marcado.'), h('button', { class: 'btn', onclick: () => { d.close(); booking(); } }, 'Agendar agora')],
    'Histórico': () => { const past = data.appointments.filter((a) => !open.includes(a)); return past.length ? past.map(card) : [empty('Sem histórico ainda.')]; },
    'Avisos': () => { api('/my/read', 'POST', {}); return data.notifications.length ? data.notifications.map((n) => h('div', { class: 'item' + (n.read ? '' : ' new') }, n.text)) : [empty('Sem notificações.')]; },
    'Meus dados': () => [h('p', {}, 'Telefone de acesso: ' + data.profile.phone), form([{ name: 'name', label: 'Nome', value: data.profile.name, required: true }, { name: 'whatsapp', label: 'WhatsApp', value: data.profile.whatsapp, type: 'tel' }, { name: 'current', label: 'Senha atual (só para trocar)', type: 'password' }, { name: 'password', label: 'Nova senha', type: 'password' }], 'Salvar', async (v) => { await api('/my/profile', 'PUT', v); toast('Dados salvos.'); }),
      h('button', { class: 'link', onclick: guard(async () => { await api('/logout', 'POST', {}); d.close(); await load(); }) }, 'Sair da conta')]
  };
  const unread = data.notifications.filter((n) => !n.read).length;
  const go = (k) => { body.replaceChildren(...views[k]()); $$('button', tabs).forEach((b) => b.classList.toggle('on', b.dataset.k === k)); };
  tabs.append(...Object.keys(views).map((k) => h('button', { 'data-k': k, onclick: () => go(k) }, k === 'Avisos' && unread ? `${k} (${unread})` : k)));
  go('Próximos');
}

// ---------- efeitos ----------
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.08 });
const observe = () => $$('.reveal:not(.in)').forEach((el) => io.observe(el));
if (!calm) {
  let tick = false;
  addEventListener('scroll', () => {
    if (tick) return; tick = true;
    requestAnimationFrame(() => {
      tick = false;
      $$('.parallax').forEach((el) => { const r = el.getBoundingClientRect(); el.style.translate = `0 ${(r.top + r.height / 2 - innerHeight / 2) * -0.04}px`; });
      const c = $('#cine').getBoundingClientRect(), p = Math.min(1, Math.max(0, -c.top / (c.height - innerHeight) * 1.4));
      $('.cine-frame').style.setProperty('--p', p);
      $('#strip').style.transform = `translateX(${-(innerHeight - $('.diagonal').getBoundingClientRect().top) * 0.35}px)`;
    });
  }, { passive: true });
  if (matchMedia('(hover:hover)').matches) document.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('.tilt');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.transform = `perspective(900px) rotateY(${((e.clientX - r.left) / r.width - 0.5) * 9}deg) rotateX(${((e.clientY - r.top) / r.height - 0.5) * -9}deg)`;
    el.onpointerleave = () => { el.style.transform = ''; };
  });
}
const spot = $('.spot');
for (const ev of ['pointermove', 'pointerdown']) spot.addEventListener(ev, (e) => { const r = spot.getBoundingClientRect(); spot.style.setProperty('--x', e.clientX - r.left + 'px'); spot.style.setProperty('--y', e.clientY - r.top + 'px'); });

const burger = $('.burger');
const menu = (on) => { document.body.classList.toggle('menu', on); burger.setAttribute('aria-expanded', on); };
burger.onclick = () => menu(!document.body.classList.contains('menu'));
$('nav').addEventListener('click', (e) => e.target.closest('a,button') && menu(false));
$$('[data-book]').forEach((b) => b.addEventListener('click', () => D && booking()));
$('#account').onclick = guard(async () => { if (!D.me) auth(); else if (D.me.role === 'CUSTOMER') await account(); else location.href = '/admin'; });

guard(async () => {
  await load();
  const token = new URLSearchParams(location.search).get('reset');
  if (token) { const d = modal('Criar nova senha', form([{ name: 'password', label: 'Nova senha (8+ caracteres)', type: 'password', required: true, minlength: 8, auto: 'new-password' }], 'Salvar senha', async (v) => { await api('/reset', 'POST', { token, ...v }); d.close(); history.replaceState(null, '', '/'); toast('Senha criada. Entre na sua conta.'); auth(); })); }
})();
