// Celá aplikace (app.js) s falešným prohlížečem: dvě karty a úpravy, do kterých přijde cizí změna.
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
// časovač aplikace (skrytí hlášky) by jen zdržoval konec testů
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
// prvky s data-* podle vykresleného HTML; klíč = všechny jejich hodnoty data-*, např. "edit3" nebo "b0 res1-0"
view.querySelectorAll = (sel) => {
  const name = sel.match(/\[(data-\w+)\]$/)[1];
  return [...html.matchAll(new RegExp(`<\\w+[^>]*${name}="[^>]*>`, 'g'))].map(([tag]) => {
    const data = [...tag.matchAll(/data-(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v]);
    return get(data.map(([k, v]) => k + v).join(' '), Object.fromEntries(data));
  });
};
view.querySelector = () => null;
const resultButton = (i, res, board) => get(board === undefined ? `b${i} res${res}` : `m${i} bd${board} res${res}`);
const sideSelect = (i, board, side) => get(`m${i} bd${board} side${side}`);
function get(key, dataset = {}) {
  if (!elements.has(key)) elements.set(key, Object.assign(element(), { key, dataset }));
  return elements.get(key);
}
globalThis.document = {
  hidden: false, activeElement: null, addEventListener() {}, getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }), body: { append() {} },
  querySelectorAll: (sel) => (sel === '#view form' ? [...elements.values()].filter((x) => html.includes(`<form id="${x.key.slice(1)}"`)) : []),
  querySelector: (sel) => (sel === '#view' ? view : sel.startsWith('.') ? null : fixed.get(sel) ?? get(sel)),
};
// hodnoty z vykresleného formuláře (bez vypnutých polí) a přes ně to, co vyplnil uživatel (form.data)
function rendered(form) {
  const part = html.slice(html.indexOf(`<form id="${form.key.slice(1)}"`)).split('</form>')[0];
  const out = {};
  for (const [, a] of part.matchAll(/<input([^>]*)>/g)) {
    const name = a.match(/name="(\w+)"/)?.[1];
    if (name && !/ disabled/.test(a)) out[name] = a.match(/ value="([^"]*)"/)?.[1] ?? '';
  }
  for (const [, name, a, body] of part.matchAll(/<select name="(\w+)"([^>]*)>(.*?)<\/select>/gs)) {
    const options = [...body.matchAll(/<option(?: value="([^"]*)")?( selected)?>([^<]*)/g)];
    const o = options.find((x) => x[2]) ?? options[0];
    if (!/ disabled/.test(a)) out[name] = o[1] ?? o[3];
  }
  return out;
}
globalThis.FormData = class {
  constructor(form) { this.data = { ...(form.defaults ||= rendered(form)), ...form.data }; }

  get(k) { return this.data[k] ?? null; }

  [Symbol.iterator]() { return Object.entries(this.data)[Symbol.iterator](); }
};

const { newTournament, newPlayer, renumber, pairNextRound, generateRoundRobin } = await import('../js/model.js');
const { newTeamTournament, newTeam, newRosterPlayer, generateTeamRoundRobin, pairNextTeamRound, defaultBoards } = await import('../js/team.js');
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

/** Soutěž čtyř družstev po dvou hráčích, uložená. */
function teams(id, system = 'dutch') {
  const t = newTeamTournament({ id, system, boards: 2, rounds: 3, initialColour: 'W' });
  for (const n of ['A', 'B', 'C', 'D']) {
    const x = newTeam(t, { name: n });
    t.teams.push(x);
    for (const p of ['H1', 'H2']) x.roster.push(newRosterPlayer(t, { name: p }));
  }
  saveTournament(t);
  return t;
}

test('výsledek zadaný po změně z jiné karty se uloží do správné partie', () => {
  open('vysledky');
  otherTab('vysledky', (t) => { addDana(t); addDana(t); t.initialColour = 'W'; pairNextRound(t); });
  go('#t=vysledky&tab=kola&kolo=1');
  otherTab('vysledky', (t) => { t.roundsData[0].pairs[0].result = '0-1'; });
  resultButton('1', '1-0').on.click();
  assert.deepEqual(loadTournament('vysledky').roundsData[0].pairs.map((g) => g.result), ['0-1', '1-0']);
});

test('družstva: sestava a výsledek po změně z jiné karty zachovají cizí výsledky', () => {
  const t = teams('sestavy');
  pairNextTeamRound(t);
  saveTournament(t);
  go('#t=sestavy&tab=kola&kolo=1');
  get('open0').on.click();
  otherTab('sestavy', (o) => {
    for (const m of o.roundsData[0].matches) m.boards = defaultBoards(o, m);
    o.roundsData[0].matches[0].boards[1].result = '0-1';
  });
  resultButton('0', '1-0', '0').on.click();
  const select = sideSelect('0', '0', 'hp');
  const [first, second] = loadTournament('sestavy').roundsData[0].matches[0].boards.map((x) => x.hp);
  select.value = String(second);
  select.on.change();
  const { boards } = loadTournament('sestavy').roundsData[0].matches[0];
  assert.deepEqual(boards.map((x) => x.result), ['1-0', '0-1']);
  assert.deepEqual(boards.map((x) => x.hp), [second, first]);
});

test('nastavení: uloží se jen změněná pole, cizí úpravy zůstanou', () => {
  open('nastaveni');
  go('#t=nastaveni&tab=turnaj');
  const form = get('#setForm');
  otherTabWhileTyping('nastaveni', (t) => { t.arbiter = 'Nová'; t.rounds = 9; t.points.hpb = 0; });
  submit(form, { name: 'Přebor' });
  const t = loadTournament('nastaveni');
  assert.deepEqual([t.name, t.arbiter, t.rounds, t.points.hpb], ['Přebor', 'Nová', 9, 0]);
});

test('nastavení: když jiná karta mezitím vylosuje, systém ani šachovnice už změnit nejde', () => {
  open('system');
  go('#t=system&tab=turnaj');
  let form = get('#setForm');
  otherTabWhileTyping('system', (t) => pairNextRound(t));
  submit(form, { system: 'rr1', pab: '0', rounds: '0' });
  const t = loadTournament('system');
  assert.deepEqual([t.system, t.points.pab, t.roundsData.length], ['dutch', 1, 1]);

  teams('sachovnice');
  go('#t=sachovnice&tab=turnaj');
  form = get('#setForm');
  otherTabWhileTyping('sachovnice', (o) => pairNextTeamRound(o));
  submit(form, { boards: '5', system: 'team-rr1', mp: '2-1' });
  const d = loadTournament('sachovnice');
  assert.deepEqual([d.boards, d.system, d.matchPoints.win], [2, 'dutch', 3]);
});

test('nastavení družstev: uloží se jen změněná pole, půlka skóre za volno sleduje počet šachovnic', () => {
  teams('druzstva');
  go('#t=druzstva&tab=turnaj');
  const form = get('#setForm');
  otherTabWhileTyping('druzstva', (t) => { t.arbiter = 'Nová'; t.matchPoints = { win: 2, draw: 1, loss: 0 }; t.pabGamePoints = 1; });
  submit(form, { city: 'Brno', boards: '6' });
  const t = loadTournament('druzstva');
  assert.deepEqual([t.city, t.arbiter, t.matchPoints.win, t.boards, t.pabGamePoints], ['Brno', 'Nová', 2, 6, 3]);
});

for (const [kind, make, tb] of [['jednotlivci', open, ['BH', 'SB', 'BPG']], ['družstva', teams, ['BH-MP', 'GP', 'BH-GP']]]) {
  test(`pomocná hodnocení (${kind}): tlačítko platí pro to hodnocení, u kterého bylo`, () => {
    for (const [button, want] of [['rm0', [tb[2], tb[1]]], ['down0', [tb[2], tb[1], tb[0]]], ['up1', [tb[2], tb[1], tb[0]]]]) {
      const id = `hodnoceni-${kind}-${button}`;
      make(id);
      otherTab(id, (t) => { t.tiebreaks = [tb[0], tb[1]]; });
      go(`#t=${id}&tab=turnaj`);
      const b = get(button);
      otherTabWhileTyping(id, (t) => { t.tiebreaks = [tb[2], tb[0], tb[1]]; });
      b.on.click();
      assert.deepEqual(loadTournament(id).tiebreaks, want, button);
    }
  });
}

test('úprava hráče a družstva nevrátí pole, která mezitím změnil někdo jiný', () => {
  open('pole');
  const { id } = loadTournament('pole').players[0];
  get(`edit${id}`).on.click();
  const form = get('#playerForm');
  otherTabWhileTyping('pole', (t) => { t.players.find((p) => p.id === id).club = 'ŠK Brno'; });
  submit(form, { rating: '1900' });
  const p = loadTournament('pole').players.find((x) => x.id === id);
  assert.deepEqual([p.rating, p.club], [1900, 'ŠK Brno']);

  const { id: tid } = teams('pole-druzstva').teams[0];
  go('#t=pole-druzstva&tab=druzstva');
  get(`team${tid}`).on.click();
  const edit = get('#teamEdit');
  otherTabWhileTyping('pole-druzstva', (t) => { t.teams.find((x) => x.id === tid).club = 'ŠK Brno'; });
  submit(edit, { name: 'Nové' });
  const x = loadTournament('pole-druzstva').teams.find((y) => y.id === tid);
  assert.deepEqual([x.name, x.club], ['Nové', 'ŠK Brno']);
});

test('rozepsaný formulář cizí změna nesmaže, ani když v něm není kurzor', () => {
  open('rozepsany');
  go('#t=rozepsany&tab=turnaj');
  const form = get('#setForm');
  otherTab('rozepsany', (t) => { t.city = 'Brno'; });
  assert.notEqual(get('#setForm'), form, 'nedotčený formulář se překreslí');
  const typed = get('#setForm');
  typed.data = { name: 'Rozepsané' };
  otherTab('rozepsany', (t) => { t.city = 'Praha'; });
  assert.equal(get('#setForm'), typed);
  submit(typed, typed.data);
  const t = loadTournament('rozepsany');
  assert.deepEqual([t.name, t.city], ['Rozepsané', 'Praha']);
});

test('každý s každým: po vytvoření rozpisu nejde hráče přidat, upravit ano', () => {
  open('rozpis');
  otherTab('rozpis', (t) => { addDana(t); t.system = 'rr'; });
  const form = get('#playerForm');
  otherTabWhileTyping('rozpis', (t) => generateRoundRobin(t)); // rozpis vytvoří jiná karta během psaní
  submit(form, { name: 'Emil' });
  assert.equal(fixed.get('#toast').textContent, 'Rozpis už je hotový, hráče přidat nejde.');
  get('#bulk').value = 'Filip\nGustav';
  get('#bulkAdd').on.click();
  assert.deepEqual(names('rozpis'), ['Adam', 'Bára', 'Dana']);

  go('#t=rozpis&tab=hraci');
  get(`edit${loadTournament('rozpis').players[0].id}`).on.click();
  submit(get('#playerForm'), { name: 'Adam Nový' });
  assert.deepEqual(names('rozpis'), ['Adam Nový', 'Bára', 'Dana']);
});

test('družstva každý s každým: po vytvoření rozpisu nejde družstvo přidat, soupisku doplnit ano', () => {
  const { id: tid } = teams('rozpis-druzstev', 'rr').teams[0];
  go('#t=rozpis-druzstev&tab=druzstva');
  const form = get('#teamForm');
  otherTabWhileTyping('rozpis-druzstev', (t) => generateTeamRoundRobin(t)); // rozpis vytvoří jiná karta během psaní
  submit(form, { name: 'E' });
  assert.equal(fixed.get('#toast').textContent, 'Rozpis už je hotový.');
  go('#t=rozpis-druzstev&tab=druzstva');
  submit(get('#teamForm'), { name: 'E' });
  get(`team${tid}`).on.click();
  submit(get('#rosterForm'), { name: 'Náhradník' });
  const t = loadTournament('rozpis-druzstev');
  assert.deepEqual(t.teams.map((x) => x.name).sort(), ['A', 'B', 'C', 'D']);
  assert.equal(t.rounds, 3);
  assert.deepEqual(t.teams.find((x) => x.id === tid).roster.map((p) => p.name), ['H1', 'H2', 'Náhradník']);
});

test('export a import: nahradí stejný turnaj, nebo ho načte jako další; klíč staré synchronizace v souboru není', async () => {
  open('prenos');
  otherTab('prenos', (t) => { t.sync = { key: 'tajne' }; t._clock = {}; });
  const exported = async (tab = 'export') => {
    let file;
    const { createObjectURL } = URL;
    URL.createObjectURL = (blob) => { file = blob; return ''; };
    go(`#t=${location.hash.match(/t=([^&]+)/)[1]}&tab=${tab}`);
    get('#dlJson').on.click();
    URL.createObjectURL = createObjectURL;
    return file.text();
  };
  const importAs = async (text, replace) => {
    let asked = 0;
    globalThis.confirm = () => { asked++; return replace; };
    go('');
    await get('#importFile').on.change({ target: { files: [{ text: async () => text }] } });
    return [new URLSearchParams(location.hash.replace('#', '')).get('t'), asked];
  };
  const text = await exported();
  assert.doesNotMatch(text, /tajne|_clock/);
  assert.ok(JSON.parse(text).updated);
  otherTab('prenos', addDana); // změna jen v tomto zařízení

  const [copy, askedCopy] = await importAs(text, false);
  assert.equal(askedCopy, 1);
  assert.notEqual(copy, 'prenos');
  assert.deepEqual([names(copy), names('prenos')], [['Adam', 'Bára'], ['Adam', 'Bára', 'Dana']]);

  assert.deepEqual(await importAs(text, true), ['prenos', 1]);
  assert.deepEqual(names('prenos'), ['Adam', 'Bára']);
  assert.equal(loadTournament('prenos').updated, JSON.parse(text).updated);

  deleteTournament('prenos'); // nové zařízení: turnaj tu není, na nic se neptá
  assert.deepEqual(await importAs(text, false), ['prenos', 0]);

  teams('prenos-druzstev', 'rr');
  go('#t=prenos-druzstev&tab=export');
  const teamText = await exported();
  assert.deepEqual(await importAs(teamText, true), ['prenos-druzstev', 1]);
  assert.equal(loadTournament('prenos-druzstev').teams.length, 4);
});
