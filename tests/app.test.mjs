// Celá aplikace (app.js) s falešným prohlížečem: dvě karty a úprava hráče.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
};
const listeners = {};
globalThis.window = { addEventListener: (ev, f) => (listeners[ev] = f), scrollTo() {}, scrollY: 0 };
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
globalThis.location = { hash: '' };
// časovače aplikace (synchronizace, skrytí hlášky) by jen zdržovaly konec testů
globalThis.setInterval = () => 0;
globalThis.setTimeout = () => 0;

// prvek si pamatuje obsluhu událostí; překreslení obrazovky (#view) všechny prvky vymění za nové
let elements = new Map();
const element = () => ({
  on: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: '', focus() {},
  addEventListener(ev, f) { this.on[ev] = f; },
});
const fixed = new Map(['#toast', '#tabs', '#topTitle', '#saveError', '#print'].map((s) => [s, element()]));
let html = '';
const view = Object.defineProperty(element(), 'innerHTML', {
  get: () => html,
  set: (v) => { html = v; elements = new Map(); },
});
view.querySelectorAll = (sel) => (sel === '[data-edit]'
  ? [...html.matchAll(/data-edit="(\d+)"/g)].map(([, id]) => get(`edit${id}`, { edit: id })) : []);
function get(key, dataset = {}) {
  if (!elements.has(key)) elements.set(key, Object.assign(element(), { dataset }));
  return elements.get(key);
}
globalThis.document = {
  hidden: false, activeElement: null, addEventListener() {}, getElementById: () => null,
  querySelector: (sel) => (sel === '#view' ? view : sel.startsWith('.') ? null : fixed.get(sel) ?? get(sel)),
};
globalThis.FormData = class {
  constructor(form) { this.data = form.data; }

  get(k) { return this.data[k] ?? ''; }
};

const { newTournament, newPlayer, renumber } = await import('../js/model.js');
const { saveTournament, loadTournament, deleteTournament } = await import('../js/store.js');
await import('../js/app.js');

const names = (id) => loadTournament(id).players.map((p) => p.name).sort();
function go(hash) {
  location.hash = hash;
  listeners.hashchange();
}
function open(id) {
  const t = newTournament({ id });
  for (const name of ['Adam', 'Bára']) t.players.push(newPlayer(t, { name }));
  renumber(t);
  saveTournament(t);
  go(`#t=${id}&tab=hraci`);
}
/** Jiná karta: vlastní kopie z úložiště, uložení a událost, kterou prohlížeč pošle ostatním kartám. */
function otherTab(id, change) {
  const t = loadTournament(id);
  change(t);
  saveTournament(t);
  listeners.storage({ key: `svycar:t:${id}` });
}
const submit = (form, data) => {
  form.data = data;
  form.on.submit({ preventDefault() {}, target: form });
};
const addDana = (t) => { t.players.push(newPlayer(t, { name: 'Dana' })); renumber(t); };

test('dvě karty: uložení v jedné nepřepíše změny z druhé', () => {
  open('dve');
  otherTab('dve', (t) => { addDana(t); t.city = 'Brno'; });
  assert.match(html, /Dana/); // karta změnu hned ukáže
  submit(get('#playerForm'), { name: 'Emil' });
  assert.deepEqual(names('dve'), ['Adam', 'Bára', 'Dana', 'Emil']);
  assert.equal(loadTournament('dve').city, 'Brno');
});

test('dvě karty: turnaj smazaný v druhé kartě se zavře a neobnoví', () => {
  open('smazany');
  deleteTournament('smazany');
  listeners.storage({ key: 'svycar:t:smazany' });
  assert.equal(location.hash, '');
  listeners.hashchange();
  assert.match(html, /Moje turnaje/);
  assert.equal(loadTournament('smazany'), null);
});

test('úprava hráče se uloží, i když jiná karta mezitím vymění seznam hráčů', () => {
  open('uprava');
  const id = loadTournament('uprava').players.find((p) => p.name === 'Adam').id;
  get(`edit${id}`).on.click();
  const form = get('#playerForm'); // rozepsaný formulář
  document.activeElement = { tagName: 'INPUT', type: 'text' };
  otherTab('uprava', addDana);
  assert.equal(get('#playerForm'), form, 'rozepsaný formulář se nepřekreslí');
  document.activeElement = null;
  submit(form, { name: 'Adam Nový', rating: '1800' });
  assert.equal(fixed.get('#toast').textContent, 'Uloženo');
  assert.deepEqual(names('uprava'), ['Adam Nový', 'Bára', 'Dana']);
  assert.equal(loadTournament('uprava').players.find((p) => p.id === id).rating, 1800);
});
