'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// h(): cria elementos usando só textContent (sem risco de injeção de HTML)
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
async function api(path, method = 'GET', body) {
  const raw = body instanceof Blob;
  document.body.classList.add('busy');
  try {
    const r = await fetch('/api' + path, { method, headers: { 'x-app': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? body : body && JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Falha na conexão.');
    return data;
  } finally { document.body.classList.remove('busy'); }
}
function toast(msg, bad) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  ($('dialog[open]') || document.body).append(t);
  setTimeout(() => t.remove(), 4500);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (d) => d.split('-').reverse().join('/');
const hhmm = (m) => m == null ? '' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const mins = (t) => t ? +t.split(':')[0] * 60 + +t.split(':')[1] : null;
const STATUS = { pending: 'Pendente', confirmed: 'Confirmado', completed: 'Concluído', cancelled: 'Cancelado', no_show: 'Não compareceu' };
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const wa = (number, text) => `https://wa.me/${String(number).replace(/\D/g, '').replace(/^(?=\d{10,11}$)/, '55')}?text=${encodeURIComponent(text)}`;
const empty = (text) => h('p', { class: 'empty' }, text);

function modal(title, ...content) {
  const d = h('dialog', {}, h('div', { class: 'dh' }, h('h3', {}, title), h('button', { class: 'x', 'aria-label': 'Fechar', onclick: () => d.close() }, '×')), ...content);
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}
const confirmBox = (msg) => new Promise((res) => {
  let ok = false;
  const d = modal('Confirmar', h('p', {}, msg), h('div', { class: 'row' },
    h('button', { class: 'btn ghost', onclick: () => d.close() }, 'Voltar'),
    h('button', { class: 'btn', onclick: () => { ok = true; d.close(); } }, 'Confirmar')));
  d.addEventListener('close', () => res(ok));
});
function field(f) {
  let input;
  if (f.type === 'select') input = h('select', { name: f.name, required: f.required }, f.options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value ?? '') }, l)));
  else if (f.type === 'textarea') input = h('textarea', { name: f.name, rows: 4, maxlength: f.max }, String(f.value ?? ''));
  else if (f.type === 'checks') return h('fieldset', {}, h('legend', {}, f.label), f.options.map(([v, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: f.name, value: String(v), checked: (f.value || []).includes(v) }), l)));
  else if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name: f.name, checked: !!f.value }), f.label);
  else input = h('input', { name: f.name, type: f.type || 'text', required: f.required, value: f.value == null ? null : String(f.value), accept: f.accept, autocomplete: f.auto, inputmode: f.mode, step: f.step, min: f.min, minlength: f.minlength });
  return h('label', {}, f.label, input);
}
function form(fields, button, submit) {
  const el = h('form', {}, fields.map((f) => f instanceof Node ? f : field(f)), h('button', { class: 'btn' }, button));
  el.addEventListener('submit', guard(async (ev) => {
    ev.preventDefault();
    const data = {};
    for (const f of fields) {
      if (f instanceof Node) continue;
      const els = $$(`[name="${f.name}"]`, el);
      data[f.name] = f.type === 'checkbox' ? els[0].checked : f.type === 'checks' ? els.filter((x) => x.checked).map((x) => isNaN(x.value) ? x.value : +x.value) : f.type === 'file' ? els[0].files[0] : els[0].value;
    }
    const btn = el.lastChild; btn.disabled = true;
    try { await submit(data, el); } finally { btn.disabled = false; }
  }));
  return el;
}
// Reduz fotos do celular antes de enviar (também converte HEIC quando o navegador sabe ler)
async function upload(file) {
  let body = file;
  if (file.type.startsWith('image/')) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (bmp) {
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = h('canvas'); c.width = bmp.width * k; c.height = bmp.height * k;
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      body = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    }
  }
  return api('/admin/upload', 'POST', body);
}
