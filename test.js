// node test.js : joue des milliers de parties au hasard et vérifie les règles.
const assert = require('assert');
const { Engine, same } = require('./engine.js');
const packs = require('./words.js');

assert(same('la pizza', 'Pizza') && same('piza', 'Pizza') && !same('chat', 'Chien') && !same('', 'Pizza'));
assert(same('oeuf au plat', 'Œuf au plat'));
for (const k in packs) for (const w of packs[k]) assert(w.length === 2 && w[0] && w[1], k + ' ' + w);

const wins = {};
for (let g = 0; g < 6000; g++) {
  let t = 1e6;
  const e = new Engine(packs, { now: () => t });
  const n = 3 + g % 14, R = k => Math.floor(Math.random() * k);
  for (let i = 0; i < n; i++) e.join('t' + i, 'J' + i, i === 0);
  e.act('t1', { a: 'start' }); assert.equal(e.s.phase, 'lobby'); // seul l'hôte lance
  e.act('t0', { a: 'cfg', v: { mode: g % 2 ? 'proche' : 'classique', jester: g % 3 === 0, laps: 1 + g % 2, imps: g % 4 } });
  e.act('t0', { a: 'start' }); assert.equal(e.s.phase, 'cards');
  const cards = e.s.players.map(p => e.card(p.tok));
  if (g % 2) assert(!JSON.stringify(cards).includes('"imp"'));
  assert(!JSON.stringify(e.view()).includes(JSON.stringify(e.s.word)));
  let steps = 0;
  while (e.s.phase !== 'end') {
    assert(++steps < 5000, 'partie bloquée en ' + e.s.phase);
    for (const p of e.s.players) p.seen = t;
    const v = e.view();
    if (!['end'].includes(v.phase)) assert(v.players.every(p => p.dead || p.role === null));
    if (v.phase === 'clues') assert(e.get(e.s.order[e.s.turn]), 'tour sans joueur');
    const r = R(100), ps = e.s.players, p = ps[R(ps.length)];
    if (r === 0 && ps.length > 3) e.act('t0', { a: 'kick', v: p.id });
    else if (r < 6) { t += 130000; for (const q of ps) q.seen = t; e.tick(); }
    else e.act(p.tok, [{ a: 'ready' }, { a: 'said' }, { a: 'vote', v: R(4) ? ps[R(ps.length)].id : 0 }, { a: 'guess', v: R(5) ? 'nul' : e.s.word }][R(4)]);
  }
  wins[e.s.win.side] = (wins[e.s.win.side] || 0) + 1;
  e.act('t0', { a: 'start' });
  if (e.s.players.length >= 3) assert.equal(e.s.phase, 'cards');
}
// Reconnexion avec le même pseudo
let t = 1e6; const e = new Engine(packs, { now: () => t });
e.join('a', 'Ana', true); const id = e.join('b', 'Bob').id;
assert.equal(e.join('c', 'Bob').name, 'Bob 2');
t += 20000; assert.equal(e.join('d', 'bob').id, id);
console.log('OK', wins);
