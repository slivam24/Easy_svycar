import test from 'node:test';
import assert from 'node:assert/strict';
import { pairDutch } from '../js/dutch.js';
import { table } from './fixtures/mastering-dutch-2026.mjs';

const pts = { '+': 1, '=': 0.5, '-': 0 };

// převod kódu z tabulky na záznam kola
function entry(code) {
  if (code === 'PAB') return { kind: 'PAB', opp: null, colour: null, points: 1 };
  if (code === 'HPB') return { kind: 'HPB', opp: null, colour: null, points: 0.5 };
  const res = code[0];
  const col = code[1];
  const opp = Number(code.slice(2));
  if (col === 'F') return { kind: res === '+' ? 'forfeitWin' : 'forfeitLoss', opp, colour: null, points: pts[res] };
  return { kind: 'game', opp, colour: col, points: pts[res] };
}

const codes = Object.fromEntries(Object.entries(table).map(([k, v]) => [k, v.split(' ')]));

function inputForRound(r) {
  const players = [];
  const others = [];
  for (const id of Object.keys(codes).map(Number)) {
    const history = codes[id].slice(0, r - 1).map(entry);
    const now = codes[id][r - 1];
    const p = { id, tpn: id, history };
    if (now === 'HPB') others.push(p);
    else players.push(p);
  }
  return { players, others, round: r, totalRounds: 9, initialColour: 'W' };
}

function expectedRound(r) {
  const pairs = new Set();
  let bye = null;
  for (const id of Object.keys(codes).map(Number)) {
    const c = codes[id][r - 1];
    if (c === 'PAB') bye = id;
    else if (c !== 'HPB') {
      const e = entry(c);
      if (e.colour === 'W') pairs.add(`${id}-${e.opp}`);
      else if (e.kind !== 'game' && id < e.opp) pairs.add(`${id}~${e.opp}`); // kontumace: barva neznámá
    }
  }
  return { pairs, bye };
}

for (let r = 1; r <= 9; r++) {
  test(`Mastering the Dutch 2026: ${r}. kolo`, () => {
    const out = pairDutch(inputForRound(r));
    const exp = expectedRound(r);
    const got = new Set(
      out.pairs.map(({ white, black }) => {
        const unordered = `${Math.min(white, black)}~${Math.max(white, black)}`;
        return exp.pairs.has(unordered) ? unordered : `${white}-${black}`;
      }),
    );
    assert.deepEqual([...got].sort(), [...exp.pairs].sort(), out.log.join('\n'));
    assert.equal(out.bye, exp.bye);
  });
}

// Testovací případy z bbpPairings (licence Apache 2.0), viz tests/fixtures/bbp/README.md
import { readFileSync } from 'node:fs';
import { trfToTournament } from '../js/trf.js';
import { buildPairingInput } from '../js/model.js';

for (const name of ['dutch_2025_C5', 'dutch_2025_C9', 'issue_7']) {
  test(`bbpPairings: ${name}`, () => {
    const dir = new URL('./fixtures/bbp/', import.meta.url);
    const t = trfToTournament(readFileSync(new URL(`${name}.trf`, dir), 'utf8'));
    const expected = readFileSync(new URL(`${name}.expected`, dir), 'utf8').trim().split('\n').slice(1);
    const out = pairDutch(buildPairingInput(t, t.roundsData.length + 1));
    const got = out.pairs.map((g) => `${g.white} ${g.black}`);
    if (out.bye !== null) got.push(`${out.bye} 0`);
    assert.deepEqual(got.sort(), expected.sort(), out.log.join('\n'));
  });
}

// Djerba 2026, Open A, 5. kolo (chess-results.com/tnr1332621.aspx): soupeř, barva, výsledek (= je remíza)
test('[C20]: níž znovu propadne hráč, kterého to nepotkalo o dvě kola dřív', () => {
  const players = `
    11b1 8w1 4b1 2w1
    12w1 5b1 3w1 1b0
    13b1 17w1 2b0 12w=
    14w1 9b1 1w0 20b1
    15b1 2w0 10b1 13w0
    16w= 20b= 12w0 14b1
    17b0 15w1 11b= 10w1
    18w1 1b0 20w0 16b=
    19b1 4w0 13b0 15w0
    20w= 16b1 5w0 7b0
    1w0 14b1 7w= 17b=
    2b0 19w1 6b1 3b=
    3w0 18b1 9w1 5b1
    4b0 11w0 19b1 6w0
    5w0 7b0 18w1 9b1
    6b= 10w0 17b= 8w=
    7w1 3b0 16w= 11w=
    8b0 13w0 15b0 19w1
    9w0 12b0 14w0 18b0
    10b= 6w= 8b1 4w0`.trim().split('\n').map((line, i) => ({
    id: i + 1,
    tpn: i + 1,
    history: line.trim().split(' ').map((c) => {
      const [, opp, colour, res] = /^(\d+)([wb])([01=])$/.exec(c);
      return { kind: 'game', opp: Number(opp), colour: colour === 'w' ? 'W' : 'B', points: res === '=' ? 0.5 : Number(res) };
    }),
  }));
  const out = pairDutch({ players, others: [], round: 5, totalRounds: 9, initialColour: 'W', points: { win: 1, draw: 0.5, loss: 0 } });
  assert.deepEqual(out.pairs.map((g) => `${g.white}-${g.black}`).sort(), '10-9 11-5 12-7 13-1 15-17 16-20 18-14 2-4 6-3 8-19'.split(' '));
});

test('1. kolo: barvy se střídají jen mezi losovanými, chybějící hráč je neobrátí (Limburg Open 2026 A)', () => {
  const absent = [7, 17, 22, 23];
  const all = Array.from({ length: 28 }, (_, i) => ({ id: i + 1, tpn: i + 1, history: [] }));
  const input = (round, players) => ({ players, others: all.filter((p) => !players.includes(p)), round, totalRounds: 7, initialColour: 'B' });
  const out = pairDutch(input(1, all.filter((p) => !absent.includes(p.id))));
  const higherWhite = out.pairs.map((g) => g.white < g.black);
  assert.deepEqual(higherWhite, higherWhite.map((_, i) => i % 2 === 1));
  // 2. kolo: č. 1 se počítá, jen když už byl losován
  const pair23 = (kind) => pairDutch({
    ...input(2, []),
    players: all.slice(1, 3).map((p) => ({ ...p, history: [{ kind: 'ZPB', opp: null, colour: null, points: 0 }] })),
    others: [{ ...all[0], history: [{ kind, opp: null, colour: null, points: 0 }] }],
  }).pairs;
  assert.deepEqual(pair23('PAB'), [{ white: 2, black: 3 }]);
  assert.deepEqual(pair23('ZPB'), [{ white: 3, black: 2 }]);
});
