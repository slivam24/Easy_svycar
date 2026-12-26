import test from 'node:test';
import assert from 'node:assert/strict';
import { newTournament, newPlayer, renumber, pairNextRound, roundRecord, generateRoundRobin, pendingGames } from '../js/model.js';
import { computeStandings } from '../js/tiebreaks.js';
import { tournamentToTRF, trfToTournament, parseTRF } from '../js/trf.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// náhodný turnaj s kontumacemi a volny
function simulate(n, rounds, seed) {
  const r = rng(seed);
  const t = newTournament({ name: 'Test', rounds });
  for (let i = 0; i < n; i++) t.players.push(newPlayer(t, { name: `Hráč ${i + 1}`, rating: 1400 + Math.floor(r() * 900) }));
  renumber(t);
  for (let k = 1; k <= rounds; k++) {
    if (k > 1 && r() < 0.6) (t.requests[k] ||= {})[t.players[Math.floor(r() * n)].id] = r() < 0.5 ? 'HPB' : 'ZPB';
    pairNextRound(t, { random: r });
    for (const g of t.roundsData[k - 1].pairs) {
      const x = r();
      g.result = x < 0.04 ? '+-' : x < 0.07 ? '-+' : x < 0.4 ? '1-0' : x < 0.7 ? '½-½' : '0-1';
    }
  }
  return t;
}

test('TRF: uložení a načtení zachová hráče i výsledky', () => {
  const t = simulate(17, 6, 42);
  const text = tournamentToTRF(t);
  const back = trfToTournament(text);
  assert.equal(back.players.length, t.players.length);
  assert.equal(back.roundsData.length, t.roundsData.length);
  assert.equal(back.initialColour, t.initialColour);
  const tpn = new Map(t.players.map((p) => [p.id, p.tpn]));
  for (const p of t.players) {
    for (let r = 1; r <= t.roundsData.length; r++) {
      const a = roundRecord(t, p.id, r);
      const b = roundRecord(back, tpn.get(p.id), r);
      const kindA = a.kind === 'absent' ? 'ZPB' : a.kind;
      const kindB = b.kind === 'absent' ? 'ZPB' : b.kind;
      assert.equal(kindB, kindA, `hráč ${p.tpn}, kolo ${r}`);
      assert.equal(b.points, a.points);
      if (a.opp) assert.equal(b.opp, tpn.get(a.opp));
      if (a.kind === 'game') assert.equal(b.colour, a.colour);
    }
  }
});

test('TRF: řádek 001 má pevné sloupce', () => {
  const t = simulate(5, 2, 7);
  const line = tournamentToTRF(t).split('\n').find((l) => l.startsWith('001'));
  assert.equal(line.slice(4, 8), '   1');
  assert.equal(line.slice(14, 19), 'Hráč ');
  assert.match(line.slice(80, 84), /^ *\d+\.\d$/);
  assert.equal(parseTRF(tournamentToTRF(t)).players[0].results.length, 2);
});

test('TRF: po načtení jde vylosovat další kolo stejně jako v původním turnaji', () => {
  const t = simulate(14, 7, 99);
  const lastPairs = t.roundsData.pop();
  const back = trfToTournament(tournamentToTRF(t));
  const tpn = new Map(t.players.map((p) => [p.id, p.tpn]));
  back.requests = Object.fromEntries(Object.entries(t.requests).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([id, ty]) => [tpn.get(Number(id)), ty]))]));
  pairNextRound(back);
  const got = back.roundsData[back.roundsData.length - 1].pairs.map((g) => `${g.white}-${g.black}`).sort();
  const exp = lastPairs.pairs.map((g) => `${tpn.get(g.white)}-${tpn.get(g.black)}`).sort();
  assert.deepEqual(got, exp);
});

test('TRF: zachová odstoupení, volno v příštím kole, datum a počet kol', () => {
  const t = simulate(12, 4, 5);
  t.rounds = 7;
  Object.assign(t, { dateFrom: '2026-01-05', dateTo: '2026-01-11' });
  const [out, hpb, later] = t.players;
  Object.assign(out, { status: 'withdrawn', withdrawnFrom: 5 });
  t.requests = { 5: { [hpb.id]: 'HPB', [out.id]: 'HPB' }, 6: { [later.id]: 'ZPB' } };
  const text = tournamentToTRF(t);
  const results = parseTRF(text).players.map((p) => p.results);
  assert.equal(results[out.tpn - 1][4].code, 'Z');
  assert.equal(results[hpb.tpn - 1][4].code, 'H');
  assert.ok(results.every((r) => r.length <= 5)); // bbpPairings: nejvýš jedno kolo dopředu
  const back = trfToTournament(text);
  assert.deepEqual([back.dateFrom, back.dateTo, back.rounds, back.system], ['2026-01-05', '2026-01-11', 7, 'dutch']);
  assert.deepEqual(back.players.filter((p) => p.status === 'withdrawn').map((p) => [p.tpn, p.withdrawnFrom]), [[out.tpn, 5]]);
  assert.deepEqual(back.requests, { 5: { [hpb.tpn]: 'HPB' } });
  t.rounds = 4;
  assert.equal(trfToTournament(tournamentToTRF(t)).rounds, 4);
});

test('TRF: každý s každým zůstane každý s každým i s odstoupením a stejným pořadím', () => {
  for (const [n, cycles] of [[7, 1], [6, 2]]) {
    const t = newTournament({ system: 'rr', cycles, tiebreaks: ['SB', 'DE', 'TOP'] });
    for (let i = 0; i < n; i++) t.players.push(newPlayer(t, { name: `P${i}`, rating: 2000 - i }));
    generateRoundRobin(t);
    const r = rng(n);
    t.roundsData.slice(0, -2).forEach((rd) => rd.pairs.forEach((g) => (g.result = r() < 0.5 ? '1-0' : '½-½')));
    Object.assign(t.players[2], { status: 'withdrawn', withdrawnFrom: t.rounds - 1 });
    const back = trfToTournament(tournamentToTRF(t));
    assert.deepEqual([back.system, back.cycles, back.rounds], ['rr', cycles, t.rounds]);
    assert.equal(back.players[2].withdrawnFrom, t.rounds - 1);
    const table = (x) => computeStandings(x, x.rounds).map((s) => [s.rank, s.player.tpn, s.points]);
    assert.deepEqual(table(back), table(t));
    for (let k = 1; k <= t.rounds; k++) assert.equal(pendingGames(back, k), pendingGames(t, k));
  }
});

test('TRF: vylosovanou barvu pozná z 1. kola, i když v něm hráč č. 1 chybí', () => {
  const t = newTournament({ rounds: 5, initialColour: 'B' });
  for (let i = 0; i < 9; i++) t.players.push(newPlayer(t, { name: `Hráč ${i + 1}`, rating: 2000 - i }));
  t.requests[1] = { 1: 'HPB' };
  pairNextRound(t);
  assert.equal(trfToTournament(tournamentToTRF(t).replace(/^XXC.*\n/m, '')).initialColour, 'B');
});
