// Synchronizace v aplikaci: jedno zařízení s falešným prohlížečem a serverem.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
};
const on = {};
globalThis.window = { addEventListener() {}, scrollTo() {}, scrollY: 0 };
globalThis.document = {
  hidden: false, activeElement: null, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: (ev, f) => (on[ev] = f),
};
globalThis.location = { hash: '' };
let es;
globalThis.EventSource = class {
  constructor() { es = this; }

  close() {}
};
let sent = [];
let status = 200;
globalThis.fetch = async (url, { body }) => {
  if (status === 200) sent.push(body);
  return { ok: status === 200, status };
};
let tick;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (f) => (tick = f);

const { initSync, attach, localChange } = await import('../js/syncui.js');
const { newSyncConfig, encodeMessage, Assembler, stamp } = await import('../js/sync.js');
const { newTournament, newPlayer, renumber } = await import('../js/model.js');
const { saveTournament, loadTournament, deleteTournament } = await import('../js/store.js');

let T = null;
initSync({ getT: () => T, render() {}, toast() {} });
globalThis.setInterval = realInterval;

const settled = () => new Promise((r) => setTimeout(r, 200));
const open = (t) => attach((T = t));
const close = () => { T = null; attach(null); };
const edit = (f) => { f(T); saveTournament(T); localChange(); };
const add = (name) => (t) => { t.players.push(newPlayer(t, { name })); renumber(t); };
async function messages(key) {
  const asm = new Assembler(key);
  const out = [];
  for (const body of sent) { const m = await asm.push(body); if (m) out.push(m); }
  return out;
}
async function deliver(key, msg, id = 'm') {
  for (const message of await encodeMessage({ f: 'other', tid: T.id, ...msg }, key)) await es.onmessage({ data: JSON.stringify({ event: 'message', id, message }) });
}
function shared(id, over = {}) {
  sent = [];
  status = 200;
  const t = newTournament({ id, sync: { ...newSyncConfig(), seenAt: Date.now(), ...over } });
  for (const name of ['P1', 'P2']) add(name)(t);
  saveTournament(t);
  return t;
}

test('změny při vypnuté synchronizaci se po zapnutí odešlou', async () => {
  const t = shared('off', { enabled: false });
  open(t);
  edit(add('Nový'));
  await settled();
  assert.equal(sent.length, 0);
  t.sync.enabled = true;
  attach(t);
  await settled();
  const [m] = await messages(t.sync.key);
  assert.ok(m.ops.some((o) => o.v?.name === 'Nový'));
  close();
});

test('odchod z turnaje a zamknutý telefon odešlou změny hned, i ty přidané během odesílání', async () => {
  const t = shared('leave');
  open(t);
  edit((x) => (x.name = 'první'));
  document.hidden = true;
  on.visibilitychange();
  document.hidden = false;
  edit((x) => (x.city = 'druhá')); // první se právě odesílá
  close();
  await settled();
  assert.deepEqual((await messages(t.sync.key)).flatMap((m) => m.ops.map((o) => o.v)), ['první', 'druhá']);
  assert.equal(loadTournament('leave').sync.outbox.length, 0);
});

test('smazaný turnaj se po doposlání změn neobnoví; neodeslané změny zůstanou ve frontě', async () => {
  open(shared('del'));
  edit((x) => (x.name = 'x'));
  close();
  deleteTournament('del');
  await settled();
  assert.equal(loadTournament('del'), null);

  open(shared('err'));
  edit((x) => (x.name = 'x'));
  status = 500;
  close();
  await settled();
  assert.equal(loadTournament('err').sync.outbox.length, 1);
});

test('po dlouhé přestávce se žádost o stav opakuje, dokud se neodešle, a odpověď ji ukončí', async () => {
  const t = shared('night', { seenAt: Date.now() - 13 * 3600 * 1000 });
  open(t);
  status = 500;
  es.onopen();
  await deliver(t.sync.key, { k: 'ops', ops: [] }); // novější zpráva nesmí žádost zrušit
  await settled();
  assert.equal(sent.length, 0);
  status = 200;
  tick();
  await settled();
  tick();
  await settled();
  assert.deepEqual((await messages(t.sync.key)).map((m) => m.k), ['hello']);
  await deliver(t.sync.key, { k: 'snap', s: { t: {}, clock: {} } });
  assert.ok(!t.sync.needState);
  // telefon zůstal otevřený přes noc a jen se znovu připojil
  sent = [];
  t.sync.seenAt = Date.now() - 13 * 3600 * 1000;
  es.onopen();
  await settled();
  assert.deepEqual((await messages(t.sync.key)).map((m) => m.k), ['hello']);
  close();
});

test('oprava údaje od zařízení s hodinami napřed platí i po obnovení stránky', () => {
  const t = shared('clock');
  const ahead = `${(Date.now() + 600000).toString(36).padStart(9, '0')}.0007.B`;
  t._clock = { '[]': stamp('A'), '["name"]': ahead };
  open(t);
  edit((x) => (x.name = 'oprava'));
  assert.ok(t._clock['["name"]'] > ahead);
  close();
});
