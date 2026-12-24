'use strict';
let me, P;
const app = $('#app');
const can = (p) => me.role === 'OWNER' || me.permissions.includes(p);
const owner = () => me.role === 'OWNER';
const item = (...c) => h('div', { class: 'item' }, ...c);
const btn = (label, fn, ghost = true) => h('button', { type: 'button', class: 'btn small' + (ghost ? ' ghost' : ''), onclick: guard(fn) }, label);
const row = (...c) => h('div', { class: 'row' }, ...c);
const reais = (c) => (c / 100).toFixed(2).replace('.', ',');
const cents = (v) => Math.round(Number(String(v).trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
const list = (arr, fn, text) => arr.length ? arr.map(fn) : [empty(text)];
let current;
const reload = () => open(current);
function editor(title, fields, save, label = 'Salvar') {
  const d = modal(title, form(fields, label, async (v, el) => { await save(v, el); d.close(); toast('Salvo.'); await reload(); }));
  return d;
}
const del = async (path, msg = 'Excluir definitivamente?') => { if (await confirmBox(msg)) { await api(path, 'DELETE'); toast('Excluído.'); await reload(); } };
const catalog = async () => (P = await api('/admin/catalog'));

function apptForm(a, clients) {
  let services = P.services.filter((s) => s.active), barbers = P.barbers.filter((b) => b.active);
  const times = h('select', { required: true }, h('option', { value: '' }, 'Escolha serviço e data'));
  const fields = [
    !a && { name: 'client', label: 'Cliente', type: 'select', options: clients.map((c) => [c.id, `${c.name} · ${c.phone}`]) },
    { name: 'service', label: 'Serviço', type: 'select', value: a?.service_id, options: services.map((s) => [s.id, s.name]) },
    { name: 'barber', label: 'Profissional', type: 'select', value: a?.barber_id, options: barbers.map((b) => [b.id, b.name]) },
    { name: 'date', label: 'Data', type: 'date', required: true, value: a?.date || P.today },
    h('label', {}, 'Horário livre', times),
    !a && { name: 'notes', label: 'Observações', type: 'textarea' }].filter(Boolean);
  const d = editor(a ? 'Alterar horário' : 'Novo agendamento', fields, (v) => api('/admin/appointments' + (a ? '/' + a.id : ''), a ? 'PUT' : 'POST', { ...v, time: times.value }));
  const fill = guard(async () => {
    const [s, b, day] = ['service', 'barber', 'date'].map((n) => $(`[name=${n}]`, d).value);
    if (!s || !b || !day) return;
    const { slots } = await api(`/availability?service=${s}&barber=${b}&date=${day}${a ? '&ignore=' + a.id : ''}`);
    times.replaceChildren(...(slots.length ? slots.map((t) => h('option', { value: String(t.min) }, t.time)) : [h('option', { value: '' }, 'Sem horários neste dia')]));
  });
  $('form', d).addEventListener('change', (e) => e.target !== times && fill());
  fill();
}
function payForm(a) {
  editor('Registrar pagamento', [
    !a && { name: 'description', label: 'Descrição', required: true },
    { name: 'value', label: 'Valor (R$)', mode: 'decimal', required: true, value: a ? reais(a.price) : '' },
    { name: 'method', label: 'Forma', type: 'select', options: ['Pix', 'Dinheiro', 'Débito', 'Crédito'].map((x) => [x, x]) },
    { name: 'date', label: 'Data', type: 'date', value: P.today }].filter(Boolean), (v) => api('/admin/payments', 'POST', { ...v, amount: cents(v.value), appointment: a?.id }));
}
function apptCard(a) {
  const openStatus = ['pending', 'confirmed'].includes(a.status);
  const set = (status, ask) => async () => { if (!ask || await confirmBox(ask)) { await api(`/admin/appointments/${a.id}/status`, 'POST', { status }); await reload(); } };
  return item(h('b', {}, `${br(a.date)} · ${a.time} — ${a.client}`), h('span', {}, `${a.service} com ${a.barber} · ${money(a.price)}`), a.notes && h('small', {}, 'Obs.: ' + a.notes),
    h('em', { class: 'tag ' + a.status }, STATUS[a.status] + (a.paid ? ' · pago' : '')),
    row(a.status === 'pending' && can('appointments.confirm') && btn('Confirmar', set('confirmed'), false),
      a.status === 'confirmed' && can('appointments.confirm') && btn('Concluir', set('completed')),
      a.status === 'confirmed' && can('appointments.confirm') && btn('Faltou', set('no_show', 'Registrar que o cliente não compareceu?')),
      openStatus && can('appointments.edit') && btn('Alterar', () => apptForm(a)),
      openStatus && can('appointments.cancel') && btn('Cancelar', set('cancelled', 'Cancelar este agendamento?')),
      !a.paid && a.status !== 'cancelled' && can('finance') && btn('Receber', () => payForm(a)),
      h('a', { class: 'btn small ghost', target: '_blank', rel: 'noopener', href: wa(a.whatsapp || a.phone, `Olá, ${a.client}! Seu horário na Barbearia Oliveira: ${a.service} com ${a.barber}, ${br(a.date)} às ${a.time}. Valor: ${money(a.price)}. Situação: ${STATUS[a.status]}.`) }, 'WhatsApp')));
}

const TABS = {
  'Início': [() => true, async (el) => {
    const d = await api('/admin/dashboard');
    const stat = (l, v) => h('div', { class: 'stat' }, h('span', {}, l), h('b', {}, String(v)));
    const stats = [];
    if (d.revenue) stats.push(stat('Faturamento hoje', money(d.revenue.day)), stat('Semana', money(d.revenue.week)), stat('Mês', money(d.revenue.month)), stat('Despesas no mês', money(d.revenue.expenses)));
    if (d.counts) stats.push(stat('Agendamentos', d.counts.total), stat('Pendentes', d.counts.pending), stat('Confirmados', d.counts.confirmed), stat('Cancelados', d.counts.cancelled));
    if (d.clients != null) stats.push(stat('Clientes', d.clients));
    el.append(h('div', { class: 'stats' }, stats));
    if (d.chart) { const max = Math.max(1, ...d.chart.flatMap((x) => [x.in, x.out])); el.append(h('h3', {}, 'Últimos 14 dias (dourado: receitas · cinza: despesas)'), h('div', { class: 'bars' }, d.chart.map((x) => h('div', { title: `${br(x.date)}: ${money(x.in)} / ${money(x.out)}` }, h('i', { style: `height:${x.in / max * 100}%` }), h('i', { style: `height:${x.out / max * 100}%` })))), row(h('small', {}, br(d.chart[0].date) + ' a ' + br(d.chart.at(-1).date) + ' · maior valor: ' + money(max)))); }
    if (d.today) el.append(h('h3', {}, 'Agenda de hoje'), ...list(d.today, (a) => item(h('b', {}, `${a.time} — ${a.client}`), h('span', {}, `${a.service} · ${a.barber} · ${STATUS[a.status]}`)), 'Nenhum horário para hoje.'),
      h('h3', {}, 'Serviços mais procurados'), ...list(d.topServices, (s) => item(`${s.name}: ${s.n}`), 'Ainda sem dados.'),
      h('h3', {}, 'Desempenho dos profissionais'), ...list(d.barbers, (b) => item(h('b', {}, b.name), h('span', {}, `${b.n} agendamentos · ${b.done || 0} concluídos${b.value != null ? ' · ' + money(b.value) : ''}`)), 'Cadastre um profissional.'));
    if (owner() && (!P.barbers.length || !P.services.some((s) => s.active))) el.prepend(item(h('b', {}, 'Para liberar o agendamento online:'), h('span', {}, '1) Em Profissionais, cadastre os barbeiros. 2) Em Serviços, coloque os preços e ative. 3) Em Agenda, confira os horários.')));
  }],
  'Agendamentos': [() => can('appointments.view'), async (el) => {
    const q = TABS.filter || {};
    const sel = (name, label, options) => field({ name, label, type: 'select', value: q[name], options: [['', 'Todos'], ...options] });
    const f = h('div', { class: 'filters' }, field({ name: 'from', label: 'De', type: 'date', value: q.from }), field({ name: 'to', label: 'Até', type: 'date', value: q.to }),
      sel('barber', 'Profissional', P.barbers.map((b) => [b.id, b.name])), sel('service', 'Serviço', P.services.map((s) => [s.id, s.name])), sel('status', 'Situação', Object.entries(STATUS)));
    const out = h('div');
    const fill = async () => { TABS.filter = Object.fromEntries($$('[name]', f).filter((x) => x.value).map((x) => [x.name, x.value])); out.replaceChildren(...list(await api('/admin/appointments?' + new URLSearchParams(TABS.filter)), apptCard, 'Nenhum agendamento encontrado.')); };
    f.addEventListener('change', guard(fill));
    el.append(can('appointments.edit') && can('clients') ? row(btn('+ Novo agendamento', async () => { const c = await api('/admin/clients'); if (!c.length) throw new Error('Cadastre o cliente primeiro na aba Clientes.'); apptForm(null, c); }, false)) : '', f, out);
    await fill();
  }],
  'Clientes': [() => can('clients'), async (el) => {
    const all = await api('/admin/clients');
    const edit = (c) => editor(c ? 'Editar cliente' : 'Novo cliente', [{ name: 'name', label: 'Nome', value: c?.name, required: true }, { name: 'phone', label: 'Telefone', type: 'tel', value: c?.phone, required: true }, { name: 'whatsapp', label: 'WhatsApp', type: 'tel', value: c?.whatsapp }, { name: 'notes', label: 'Observações', type: 'textarea', value: c?.notes }], (v) => api('/admin/clients' + (c ? '/' + c.id : ''), c ? 'PUT' : 'POST', v));
    const out = h('div');
    const fill = (t) => out.replaceChildren(...list(all.filter((c) => (c.name + c.phone).toLowerCase().includes(t)), (c) => item(h('b', {}, c.name), h('span', {}, `${c.phone} · ${c.visits} agendamento(s)${c.account ? ' · com conta' : ''}`), c.notes && h('small', {}, c.notes),
      row(btn('Editar', () => edit(c)), can('appointments.view') && btn('Histórico', async () => modal(c.name, ...list(await api('/admin/clients/' + c.id), (a) => item(`${br(a.date)} ${a.time} · ${a.service} · ${a.barber} · ${STATUS[a.status]}`), 'Sem atendimentos.'))),
        can('password.reset') && btn('Link de senha', async () => { const r = await api(`/admin/clients/${c.id}/reset`, 'POST', {}); const url = location.origin + r.path; modal('Link de acesso', h('p', {}, 'Vale por 1 hora. Envie somente para o próprio cliente.'), h('p', {}, h('small', {}, url)), h('a', { class: 'btn', target: '_blank', rel: 'noopener', href: wa(r.whatsapp, 'Olá! Crie sua senha na Barbearia Oliveira: ' + url) }, 'Enviar pelo WhatsApp')); }))), 'Nenhum cliente.'));
    el.append(row(btn('+ Novo cliente', () => edit(), false)), h('input', { placeholder: 'Buscar por nome ou telefone', oninput: (e) => fill(e.target.value.toLowerCase()) }), h('br'), out);
    fill('');
  }],
  'Serviços': [owner, async (el) => {
    const edit = (s) => editor(s ? 'Editar serviço' : 'Novo serviço', [{ name: 'name', label: 'Nome', value: s?.name, required: true }, { name: 'description', label: 'Descrição', type: 'textarea', value: s?.description }, { name: 'value', label: 'Preço (R$)', mode: 'decimal', value: s ? reais(s.price) : '', required: true }, { name: 'duration', label: 'Duração (minutos)', type: 'number', value: s?.duration || 30, required: true }, { name: 'file', label: 'Foto (opcional)', type: 'file', accept: 'image/*' }, { name: 'active', label: 'Ativo (aparece no site)', type: 'checkbox', value: s ? s.active : true }],
      async (v) => { const image = v.file ? (await upload(v.file)).url : s?.image; await api('/admin/services' + (s ? '/' + s.id : ''), s ? 'PUT' : 'POST', { ...v, file: undefined, price: cents(v.value), image }); });
    el.append(row(btn('+ Novo serviço', () => edit(), false)), ...list(P.services, (s) => item(s.image && h('img', { src: s.image, alt: '' }), h('b', {}, s.name), h('span', {}, `${money(s.price)} · ${s.duration} min`), h('em', { class: 'tag' }, s.active ? 'Ativo' : 'Desativado'), row(btn('Editar', () => edit(s)))), 'Nenhum serviço.'));
  }],
  'Profissionais': [() => can('barbers.view'), async (el) => {
    const edit = (b) => {
      const hours = b?.hours ? JSON.parse(b.hours) : {};
      const grid = h('fieldset', {}, h('legend', {}, 'Horário individual (vazio = horário da barbearia)'), DAYS.map((d, i) => h('div', { 'data-day': String(i) }, h('b', {}, d), row(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: hours[i] === null }), 'Folga')), h('div', { class: 'filters' }, h('input', { type: 'time', value: hhmm(hours[i]?.[0]), 'aria-label': d + ' entrada' }), h('input', { type: 'time', value: hhmm(hours[i]?.[1]), 'aria-label': d + ' saída' })))));
      editor(b ? 'Editar profissional' : 'Novo profissional', [{ name: 'name', label: 'Nome', value: b?.name, required: true }, { name: 'bio', label: 'Apresentação', value: b?.bio }, { name: 'file', label: 'Foto', type: 'file', accept: 'image/*' }, { name: 'services', label: 'Serviços que realiza', type: 'checks', options: P.services.map((s) => [s.id, s.name]), value: b ? b.services : P.services.map((s) => s.id) }, grid, { name: 'active', label: 'Ativo', type: 'checkbox', value: b ? b.active : true }],
        async (v) => {
          const own = {};
          $$('[data-day]', grid).forEach((r) => { const [off, a, z] = $$('input', r); if (off.checked) own[r.dataset.day] = null; else if (a.value && z.value) own[r.dataset.day] = [mins(a.value), mins(z.value)]; });
          const photo = v.file ? (await upload(v.file)).url : b?.photo;
          await api('/admin/barbers' + (b ? '/' + b.id : ''), b ? 'PUT' : 'POST', { ...v, file: undefined, photo, hours: own });
        });
    };
    el.append(owner() ? row(btn('+ Novo profissional', () => edit(), false)) : '', ...list(P.barbers, (b) => item(b.photo && h('img', { src: b.photo, alt: '' }), h('b', {}, b.name), h('span', {}, b.bio), h('em', { class: 'tag' }, b.active ? 'Ativo' : 'Inativo'), owner() && row(btn('Editar', () => edit(b)))), 'Nenhum profissional cadastrado.'));
  }],
  'Agenda': [() => can('schedule'), async (el) => {
    const hours = h('form', {}, [1, 2, 3, 4, 5, 6, 0].map((d) => { const x = P.hours.find((y) => y.weekday === d); return h('fieldset', { 'data-day': String(d) }, h('legend', {}, DAYS[d]), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!x }), 'Aberto'), h('div', { class: 'filters' }, [['Abre', x?.open], ['Fecha', x?.close], ['Pausa início', x?.break_start], ['Pausa fim', x?.break_end]].map(([l, v]) => h('label', {}, l, h('input', { type: 'time', value: hhmm(v) }))))); }), h('button', { class: 'btn' }, 'Salvar horários'));
    hours.addEventListener('submit', guard(async (e) => {
      e.preventDefault();
      const out = $$('[data-day]', hours).filter((f) => $('input', f).checked).map((f) => { const [open, close, bs, be] = $$('input[type=time]', f).map((i) => mins(i.value)); return { weekday: +f.dataset.day, open, close, break_start: bs != null && be != null ? bs : null, break_end: be }; });
      await api('/admin/hours', 'PUT', { hours: out }); toast('Horários salvos.'); await catalog();
    }));
    el.append(h('h3', {}, 'Bloquear data ou horário'), row(btn('+ Bloqueio', () => editor('Bloquear', [{ name: 'date', label: 'Data', type: 'date', value: P.today, required: true }, { name: 'from', label: 'Início', type: 'time', value: '00:00', required: true }, { name: 'until', label: 'Fim', type: 'time', value: '23:59', required: true }, { name: 'barber', label: 'Profissional', type: 'select', options: [['', 'Todos'], ...P.barbers.map((b) => [b.id, b.name])] }, { name: 'reason', label: 'Motivo' }], async (v) => { const r = await api('/admin/blocks', 'POST', { ...v, start: mins(v.from), end: mins(v.until) }); if (r.existing) modal('Atenção', h('p', {}, `Já existem ${r.existing} agendamento(s) nesse período. Eles não foram cancelados: avise os clientes.`)); }), false)),
      ...list(P.blocks, (k) => item(h('b', {}, `${br(k.date)} · ${hhmm(k.start)}–${hhmm(k.end)}`), h('span', {}, `${k.barber || 'Todos'}${k.reason ? ' · ' + k.reason : ''}`), row(btn('Remover', () => del('/admin/blocks/' + k.id, 'Remover bloqueio?')))), 'Nenhum bloqueio futuro.'),
      h('h3', {}, 'Dias e horários de funcionamento'), hours);
  }],
  'Galeria': [() => can('content'), async (el) => {
    const cats = [['cortes', 'Cortes'], ['barba', 'Barba'], ['ambiente', 'Ambiente'], ['trabalhos', 'Trabalhos'], ['videos', 'Vídeos']];
    const edit = (m) => editor(m ? 'Editar ou substituir' : 'Enviar foto ou vídeo', [{ name: 'file', label: m ? 'Substituir arquivo (opcional)' : 'Arquivo (foto ou vídeo até 60 MB)', type: 'file', accept: 'image/*,video/mp4,video/quicktime,video/webm', required: !m }, { name: 'category', label: 'Categoria', type: 'select', options: cats, value: m?.category }, { name: 'caption', label: 'Legenda', value: m?.caption }, { name: 'position', label: 'Ordem (menor aparece antes)', type: 'number', value: m?.position ?? 0 }],
      async (v) => { const up = v.file ? await upload(v.file) : {}; await api('/admin/media' + (m ? '/' + m.id : ''), m ? 'PUT' : 'POST', { ...v, file: undefined, ...up }); });
    el.append(row(btn('+ Enviar', () => edit(), false)), ...list(P.media, (m) => item(m.type === 'video' ? h('video', { src: m.url + '#t=0.1', preload: 'metadata', controls: true, playsInline: true }) : h('img', { src: m.url, alt: '' }), h('span', {}, `${m.category} · ordem ${m.position} ${m.caption}`),
      row(btn('Editar/substituir', () => edit(m)), m.type === 'image' && btn('Usar como capa', async () => { await api('/admin/settings', 'PUT', { hero: m.url }); toast('Capa atualizada.'); }), m.type === 'video' && btn('Usar no vídeo de destaque', async () => { await api('/admin/settings', 'PUT', { video: m.url }); toast('Vídeo definido.'); }), btn('Excluir', () => del('/admin/media/' + m.id)))), 'Galeria vazia.'));
  }],
  'Avaliações': [() => can('reviews'), async (el) => {
    el.append(...list(await api('/admin/reviews'), (r) => item(h('b', {}, `${'★'.repeat(r.rating)} ${r.name}`), h('span', {}, r.text), h('em', { class: 'tag' }, r.approved ? 'No site' : 'Oculta'), row(btn(r.approved ? 'Ocultar' : 'Publicar', async () => { await api('/admin/reviews/' + r.id, 'PUT', { approved: !r.approved }); await reload(); }), btn('Excluir', () => del('/admin/reviews/' + r.id)))), 'Nenhuma avaliação ainda.'));
  }],
  'Financeiro': [() => can('finance'), async (el) => {
    const range = TABS.range || {};
    const d = await api('/admin/finance?' + new URLSearchParams(range));
    const pick = (name, label) => h('label', {}, label, h('input', { type: 'date', value: d[name], onchange: guard(async (e) => { TABS.range = { from: d.from, to: d.to, [name]: e.target.value }; await reload(); }) }));
    const csv = () => {
      const esc = (v) => '"' + String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
      const text = '\ufeff' + [['Data', 'Tipo', 'Descrição', 'Forma', 'Valor'], ...d.moves.map((m) => [br(m.date), m.kind === 'payment' ? 'Receita' : 'Despesa', m.description, m.method, reais(m.amount)])].map((r) => r.map(esc).join(';')).join('\n');
      h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: `relatorio ${d.from} a ${d.to}.csv` }).click();
    };
    el.append(h('div', { class: 'filters' }, pick('from', 'De'), pick('to', 'Até')),
      h('div', { class: 'stats' }, [['Receitas', d.income], ['Despesas', d.expenses], ['Saldo', d.income - d.expenses]].map(([l, v]) => h('div', { class: 'stat' }, h('span', {}, l), h('b', {}, money(v))))), h('br'),
      row(btn('+ Receita', () => payForm(), false), btn('+ Despesa', () => editor('Registrar despesa', [{ name: 'description', label: 'Descrição', required: true }, { name: 'value', label: 'Valor (R$)', mode: 'decimal', required: true }, { name: 'date', label: 'Data', type: 'date', value: P.today }], (v) => api('/admin/expenses', 'POST', { ...v, amount: cents(v.value) }))), btn('Baixar relatório', csv)),
      h('h3', {}, 'Movimentações'), ...list(d.moves, (m) => item(h('b', {}, (m.kind === 'payment' ? '+ ' : '− ') + money(m.amount)), h('span', {}, `${br(m.date)} · ${m.description} ${m.method}`), owner() && row(btn('Excluir', () => del(`/admin/${m.kind}s/${m.id}`)))), 'Sem movimentações no período.'));
  }],
  'Gerentes': [owner, async (el) => {
    const data = await api('/admin/managers');
    const names = { 'appointments.view': 'Ver agendamentos', 'appointments.confirm': 'Confirmar e concluir', 'appointments.cancel': 'Cancelar', 'appointments.edit': 'Criar e alterar horários', clients: 'Clientes', schedule: 'Gerenciar agenda', 'barbers.view': 'Consultar profissionais', operations: 'Alterar endereço e telefone', content: 'Galeria e textos do site', reviews: 'Moderar avaliações', finance: 'Dados financeiros (restrito)', 'password.reset': 'Gerar link de senha de clientes' };
    const edit = (u) => editor(u ? 'Editar gerente' : 'Novo gerente', [{ name: 'name', label: 'Nome', value: u?.name, required: true }, !u && { name: 'login', label: 'Login (começa com letra)', required: true, auto: 'off' }, { name: 'password', label: u ? 'Nova senha (opcional)' : 'Senha (8+)', type: 'password', required: !u, auto: 'new-password' }, { name: 'permissions', label: 'Permissões', type: 'checks', options: data.perms.map((p) => [p, names[p]]), value: u ? u.permissions : data.defaults }, u && { name: 'active', label: 'Acesso ativo', type: 'checkbox', value: u.active }].filter(Boolean),
      (v) => api('/admin/managers' + (u ? '/' + u.id : ''), u ? 'PUT' : 'POST', v));
    el.append(row(btn('+ Novo gerente', () => edit(), false)), ...list(data.list, (u) => item(h('b', {}, u.name), h('span', {}, u.login), h('em', { class: 'tag' }, u.active ? 'Ativo' : 'Desativado'), row(btn('Permissões e acesso', () => edit(u)))), 'Nenhum gerente.'));
  }],
  'Configurações': [() => owner() || can('content') || can('operations'), async (el) => {
    const s = P.settings;
    const text = (name, label, type) => ({ name, label, type, value: s[name] });
    const fields = [];
    if (owner()) fields.push(text('name', 'Nome da barbearia'), { name: 'logoFile', label: 'Trocar logo (opcional)', type: 'file', accept: 'image/*' }, text('whatsapp', 'WhatsApp oficial (com DDD)', 'tel'));
    if (owner() || can('operations') || can('content')) fields.push(text('phone', 'Telefone'), text('address', 'Endereço (ativa o mapa)'));
    if (can('content')) fields.push(text('headline', 'Frase de impacto'), text('subheadline', 'Texto de apoio', 'textarea'), text('about', 'História da barbearia', 'textarea'), text('differentials', 'Diferenciais (um por linha)', 'textarea'), text('instagram', 'Instagram (link https://)'), text('facebook', 'Facebook (link)'), text('tiktok', 'TikTok (link)'));
    if (owner()) fields.push(text('slot_step', 'Intervalo entre horários (min)', 'number'), text('min_advance', 'Antecedência mínima para agendar (min)', 'number'), text('max_days', 'Agenda aberta por quantos dias', 'number'), text('cancel_hours', 'Cliente cancela/reagenda até quantas horas antes', 'number'), { name: 'auto_confirm', label: 'Confirmar agendamentos automaticamente', type: 'checkbox', value: s.auto_confirm === '1' });
    el.append(form(fields, 'Salvar configurações', async ({ logoFile, ...v }) => {
      if (logoFile) v.logo = (await upload(logoFile)).url;
      if ('auto_confirm' in v) v.auto_confirm = v.auto_confirm ? '1' : '0';
      await api('/admin/settings', 'PUT', v); toast('Configurações salvas.'); await catalog();
    }));
  }]
};

async function open(name) {
  current = name;
  await catalog();
  const el = h('div', {}, h('h2', {}, name));
  await TABS[name][1](el);
  const nav = h('div', { class: 'tabs chips' }, Object.keys(TABS).filter((k) => Array.isArray(TABS[k]) && TABS[k][0]()).map((k) => h('button', { class: k === name ? 'on' : '', onclick: guard(() => open(k)) }, k)),
    h('button', { onclick: guard(async () => { await api('/logout', 'POST', {}); location.reload(); }) }, 'Sair'));
  app.replaceChildren(nav, el);
  $('.tabs').scrollLeft = $('.tabs .on').offsetLeft - 20;
}
function loginScreen(setup) {
  app.className = 'admin login';
  app.replaceChildren(h('img', { src: '/img/logo.jpg', alt: 'Barbearia Oliveira' }), h('h2', {}, setup ? 'Configuração inicial' : 'Área da equipe'),
    form([setup && { name: 'token', label: 'Código de instalação (SETUP_TOKEN)', type: 'password', required: true }, setup && { name: 'name', label: 'Seu nome', required: true },
      { name: 'login', label: 'Login', required: true, auto: 'username' }, { name: 'password', label: 'Senha', type: 'password', required: true, auto: setup ? 'new-password' : 'current-password' }].filter(Boolean), setup ? 'Salvar proprietário' : 'Entrar',
    async (v) => { await api(setup ? '/setup' : '/login', 'POST', v); location.href = '/admin'; }),
    !setup && h('a', { class: 'link', href: '/admin?setup' }, 'Proprietário esqueceu a senha? (exige o código do servidor)'),
    !setup && h('small', {}, 'Gerente sem senha: peça uma nova ao proprietário.'));
}
guard(async () => {
  const pub = await api('/public');
  me = pub.me;
  if (location.search === '?setup' || pub.needsSetup) return loginScreen(true);
  if (!me || me.role === 'CUSTOMER') return loginScreen(false);
  app.className = 'admin';
  $('#who').textContent = `${me.name} · ${owner() ? 'Proprietário' : 'Gerente'}`;
  await open('Início');
})();
