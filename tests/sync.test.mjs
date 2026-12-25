import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diffOps, applyOps, stamp, observe, snapshot, mergeSnapshot, shareable, encodeMessage, Assembler,
  newSyncConfig, joinLink, parseJoin,
} from '../js/sync.js';
import { newTournament, newPlayer, renumber, pairNextRound } from '../js/model.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

function base() {
  const t = newTournament({ name: 'Test', rounds: 3 });
  for (let i = 0; i < 8; i++) t.players.push(newPlayer(t, { name: `H${i}`, rating: 2000 - i }));
  renumber(t);
  t.initialColour = 'W';
  return t;
}

// dvě zařízení: změny se posílají jako ops s razítky
function device(t, id) {
  return { t: clone(t), base: clone(t), id };
}
function local(dev, mutate) {
  mutate(dev.t);
  const ops = diffOps(dev.base, dev.t).map((o) => ({ ...o, ts: stamp(dev.id) }));
  applyOps(dev.t, ops); // zapíše hodiny
  dev.base = clone(dev.t);
  return ops;
}
function remote(dev, ops) {
  ops.forEach((o) => observe(o.ts));
  applyOps(dev.t, ops);
  dev.base = clone(dev.t);
}

test('změny z jednoho zařízení se na druhém projeví', () => {
  const t = base();
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  const B = device(t, 'B');
  const ops = local(A, (x) => pairNextRound(x));
  remote(B, ops);
  assert.deepEqual(shareable(B.t), shareable(A.t));
  assert.equal(B.t.roundsData.length, 1);
});

test('souběžně zadané výsledky do různých partií se nepřepíšou', () => {
  const t = base();
  pairNextRound(t);
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  const B = device(t, 'B');
  const opsA = local(A, (x) => { x.roundsData[0].pairs[0].result = '1-0'; });
  const opsB = local(B, (x) => { x.roundsData[0].pairs[3].result = '½-½'; });
  remote(A, opsB);
  remote(B, opsA);
  for (const d of [A, B]) {
    assert.equal(d.t.roundsData[0].pairs[0].result, '1-0');
    assert.equal(d.t.roundsData[0].pairs[3].result, '½-½');
  }
  assert.deepEqual(shareable(A.t), shareable(B.t));
});

test('stejná partie na dvou zařízeních: platí pozdější zápis, na obou stejně', () => {
  const t = base();
  pairNextRound(t);
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  const B = device(t, 'B');
  const opsA = local(A, (x) => { x.roundsData[0].pairs[1].result = '1-0'; });
  const opsB = local(B, (x) => { x.roundsData[0].pairs[1].result = '0-1'; });
  remote(A, opsB);
  remote(B, opsA);
  assert.equal(A.t.roundsData[0].pairs[1].result, '0-1');
  assert.equal(B.t.roundsData[0].pairs[1].result, '0-1');
});

test('zpráva doručená dvakrát nebo pozdě nic nepokazí', () => {
  const t = base();
  pairNextRound(t);
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  const B = device(t, 'B');
  const old = local(A, (x) => { x.roundsData[0].pairs[0].result = '1-0'; });
  const newer = local(A, (x) => { x.roundsData[0].pairs[0].result = '½-½'; });
  remote(B, newer);
  remote(B, old); // starší přijde pozdě
  remote(B, newer); // a ještě jednou
  assert.equal(B.t.roundsData[0].pairs[0].result, '½-½');
});

test('zrušené a znovu vylosované kolo přebije starší výsledky v tom kole', () => {
  const t = base();
  pairNextRound(t);
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  const B = device(t, 'B');
  const r1 = local(B, (x) => { x.roundsData[0].pairs[0].result = '1-0'; });
  const r2 = local(A, (x) => { x.roundsData.pop(); x.players[0].name = 'Opraveno'; pairNextRound(x); });
  remote(A, r1); // výsledek k už zrušenému losování přijde pozdě
  remote(B, r2);
  assert.equal(A.t.roundsData[0].pairs[0].result, null);
  assert.deepEqual(shareable(A.t), shareable(B.t));
});

test('nové zařízení dostane celý stav (snapshot) a pak navazuje', () => {
  const t = base();
  pairNextRound(t);
  t._clock = { '[]': stamp('A') };
  const A = device(t, 'A');
  local(A, (x) => { x.roundsData[0].pairs[2].result = '0-1'; });
  const fresh = { id: A.t.id, _clock: {} };
  mergeSnapshot(fresh, clone(snapshot(A.t)));
  assert.deepEqual(shareable(fresh), shareable(A.t));
});

test('šifrovaná zpráva: rozdělení na části, složení, cizí klíč nic nepřečte', async () => {
  const cfg = newSyncConfig();
  const big = { k: 'snap', data: Array.from({ length: 3000 }, (_, i) => `hráč ${i} ${Math.sin(i)}`) };
  const parts = await encodeMessage(big, cfg.key);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 4096));
  const asm = new Assembler(cfg.key);
  let out = null;
  for (const p of [...parts].reverse()) out = (await asm.push(p)) || out;
  assert.deepEqual(out, big);
  const other = new Assembler(newSyncConfig().key);
  let bad = null;
  for (const p of parts) bad = (await other.push(p)) || bad;
  assert.equal(bad, null);
  assert.ok(!parts.join('').includes('hráč'));
});

test('odkaz pro připojení: klíč je jen za #', () => {
  const t = base();
  t.sync = newSyncConfig();
  const link = joinLink(t, 'https://example.org/app/');
  assert.ok(link.startsWith('https://example.org/app/#sync='));
  const j = parseJoin(new URL(link).hash);
  assert.equal(j.topic, t.sync.topic);
  assert.equal(j.key, t.sync.key);
  assert.equal(j.server, 'https://ntfy.sh');
  assert.equal(parseJoin('#t=abc'), null);
});

// ------------------------------------------------------------------ souběžné změny seznamů
const names = (t) => t.players.map((p) => p.name).sort().join();

test('hráči přidaní současně na dvou zařízeních zůstanou oba, s různými čísly', () => {
  const t = { ...base(), sync: {} };
  const a = device(t, 'A');
  const b = device(t, 'B');
  const add = (name) => (x) => { x.players.push(newPlayer(x, { name })); renumber(x); };
  const oa = local(a, add('Anna'));
  const ob = local(b, add('Bob'));
  remote(a, ob);
  remote(b, oa);
  for (const d of [a, b]) {
    renumber(d.t);
    assert.match(names(d.t), /Anna,Bob/);
    assert.deepEqual(d.t.players.map((p) => p.tpn), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  }
  assert.deepEqual(a.t.players, b.t.players);
});

test('oprava výsledku a volna přežijí losování dalšího kola na jiném zařízení', () => {
  const t = base();
  pairNextRound(t);
  t.roundsData[0].pairs.forEach((g) => (g.result = '1-0'));
  const a = device(t, 'A');
  const b = device(t, 'B');
  const ob = local(b, (x) => { x.roundsData[0].pairs[0].result = '0-1'; x.requests[3] = { 1: 'HPB' }; });
  const oa = local(a, (x) => { pairNextRound(x); x.requests[3] = { 2: 'ZPB' }; });
  remote(a, ob);
  remote(b, oa);
  for (const d of [a, b]) {
    assert.equal(d.t.roundsData.length, 2);
    assert.equal(d.t.roundsData[0].pairs[0].result, '0-1');
    assert.deepEqual(d.t.requests[3], { 1: 'HPB', 2: 'ZPB' });
  }
});

test('náhodné souběžné změny: všechna zařízení i nově připojené skončí se stejným turnajem', () => {
  const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, y]) => JSON.stringify(y) !== '{}').sort(([p], [q]) => (p < q ? -1 : 1))) : v));
  for (let seed = 1; seed <= 300; seed++) {
    let s = seed;
    const rnd = (n) => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return Math.floor((s / 2147483648) * n);
    };
    const start = { ...base(), rounds: 6, _clock: { '[]': '000000000.0000.0' } };
    const log = []; // server: jedno pořadí zpráv pro všechny
    const devs = ['A', 'B', 'C'].map((id, i) => ({ id, t: clone(start), base: shareable(start), seen: 0, now: i * 40, out: [] }));
    const nextId = () => 100 + log.length * 10 + rnd(1e9);
    const emit = (d) => {
      const ops = diffOps(d.base, shareable(d.t)).map((o) => ({ ...o, ts: `${(++d.now).toString(36).padStart(9, '0')}.0000.${d.id}` }));
      applyOps(d.t, ops);
      d.base = shareable(d.t);
      d.out.push(...ops);
    };
    const send = (d) => {
      if (d.out.length) log.push({ f: d.id, ops: clone(d.out) });
      d.out = [];
    };
    const receive = (d) => {
      const m = log[d.seen++];
      if (m.f === d.id) return;
      for (const o of m.ops) d.now = Math.max(d.now, parseInt(o.ts, 36));
      applyOps(d.t, m.ops);
      d.base = shareable(d.t);
      renumber(d.t);
      emit(d);
    };
    const edits = [
      (t) => { t.players.push(newPlayer(t, { id: nextId(), name: `N${rnd(1000)}`, rating: rnd(5) * 500 })); renumber(t); },
      (t) => { t.players.splice(rnd(t.players.length), 1); renumber(t); },
      (t) => { const p = t.players[rnd(t.players.length)]; if (p) { p.rating = rnd(3000); renumber(t); } },
      (t) => { const rd = t.roundsData[rnd(t.roundsData.length)]; const g = rd?.pairs[rnd(rd.pairs.length)]; if (g) g.result = ['1-0', '0-1', null][rnd(3)]; },
      (t) => { t.roundsData.push({ rid: `r${nextId()}`, pairs: [0, 1, 2].map((i) => ({ white: i, black: i + 3, result: null })), byes: [] }); },
      (t) => { t.roundsData.pop(); },
      (t) => { (t.requests[1 + rnd(3)] ||= {})[rnd(4)] = ['HPB', 'ZPB'][rnd(2)]; },
      (t) => { t.name = `T${rnd(99)}`; t.tiebreaks = t.tiebreaks.slice(rnd(2)); },
    ];
    for (let step = 0; step < 60; step++) {
      const d = devs[rnd(3)];
      const what = rnd(3);
      if (what === 0) { edits[rnd(edits.length)](d.t); emit(d); } else if (what === 1) send(d);
      else if (d.seen < log.length) receive(d);
    }
    for (let i = 0; devs.some((d) => d.out.length || d.seen < log.length); i++) {
      assert.ok(i < 200, `zařízení si posílají změny pořád dokola (${seed})`);
      for (const d of devs) { send(d); while (d.seen < log.length) receive(d); }
    }
    const joined = { id: 'x' };
    mergeSnapshot(joined, clone(snapshot(devs[0].t)));
    for (const t of [devs[1].t, devs[2].t, joined]) assert.equal(canon(shareable(t)), canon(shareable(devs[0].t)), `seed ${seed}`);
    assert.ok(devs[0].t.roundsData.every(Boolean));
  }
});
