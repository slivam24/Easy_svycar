// Celá aplikace (app.js) s falešným prohlížečem: dvě karty, úprava hráče a družstva.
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
view.querySelectorAll = (sel) => {
  const key = sel.match(/^\[data-(\w+)\]$/)?.[1];
  return key ? [...html.matchAll(new RegExp(`data-${key}="(\\d+)"`, 'g'))].map(([, id]) => get(key + id, { [key]: id })) : [];
};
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
const { newTeamTournament, newTeam, newRosterPlayer, generateTeamRoundRobin } = await import('../js/team.js');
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
/** Totéž, když je tady rozepsané pole: obrazovka se překreslí až po jeho opuštění. */
function otherTabWhileTyping(id, change) {
  document.activeElement = { tagName: 'INPUT', type: 'text' };
  otherTab(id, change);
  document.activeElement = null;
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
  otherTabWhileTyping('uprava', addDana);
  assert.equal(get('#playerForm'), form, 'rozepsaný formulář se nepřekreslí');
  submit(form, { name: 'Adam Nový', rating: '1800' });
  assert.equal(fixed.get('#toast').textContent, 'Uloženo');
  assert.deepEqual(names('uprava'), ['Adam Nový', 'Bára', 'Dana']);
  assert.equal(loadTournament('uprava').players.find((p) => p.id === id).rating, 1800);
});

test('odstoupení hráče se uloží, i když jiná karta mezitím vymění seznam hráčů', () => {
  open('odstoupeni');
  const id = loadTournament('odstoupeni').players.find((p) => p.name === 'Adam').id;
  get(`edit${id}`).on.click();
  otherTabWhileTyping('odstoupeni', addDana);
  get('#withdraw').on.click();
  assert.equal(loadTournament('odstoupeni').players.find((p) => p.id === id).status, 'withdrawn');
  assert.deepEqual(names('odstoupeni'), ['Adam', 'Bára', 'Dana']);
});

const teamActions = {
  název: [() => submit(get('#teamEdit'), { name: 'Nový název', club: 'ŠK' }), (x) => assert.deepEqual([x.name, x.club], ['Nový název', 'ŠK'])],
  'přidání na soupisku': [() => submit(get('#rosterForm'), { name: 'Nováček' }), null, ['Host', 'H1', 'H2', 'H3', 'Nováček']],
  'vložení soupisky': [() => { get('#rosterBulk').value = 'X1\nX2; 1500'; get('#rosterBulkAdd').on.click(); }, null, ['Host', 'H1', 'H2', 'H3', 'X1', 'X2']],
  odstoupení: [() => get('#withdrawTeam').on.click(), (x) => assert.equal(x.status, 'withdrawn')],
  'posun na soupisce': [() => get('pdown0').on.click(), null, ['Host', 'H2', 'H1', 'H3']], // tady je H1 první
  'odebrání ze soupisky': [() => get('prm1').on.click(), null, ['Host', 'H1', 'H3']], // tady je druhý H2
};
for (const [name, [act, check, roster = ['Host', 'H1', 'H2', 'H3']]] of Object.entries(teamActions)) {
  test(`úprava družstva (${name}) se uloží, i když jiná karta mezitím změní soutěž`, () => {
    const id = `druzstvo-${name}`;
    const t = newTeamTournament({ id, system: 'rr', boards: 2 });
    for (const n of ['A', 'B', 'C']) {
      const x = newTeam(t, { name: n });
      t.teams.push(x);
      for (const p of ['H1', 'H2', 'H3']) x.roster.push(newRosterPlayer(t, { name: p }));
    }
    generateTeamRoundRobin(t);
    saveTournament(t);
    go(`#t=${id}&tab=druzstva`);
    const { id: tid } = t.teams[0];
    get(`team${tid}`).on.click();
    otherTabWhileTyping(id, (o) => {
      o.city = 'Brno';
      o.teams.find((x) => x.id === tid).roster.unshift(newRosterPlayer(o, { name: 'Host' }));
    });
    act();
    const saved = loadTournament(id);
    const team = saved.teams.find((x) => x.id === tid);
    assert.equal(saved.city, 'Brno');
    assert.deepEqual(team.roster.map((p) => p.name), roster);
    check?.(team);
  });
}
