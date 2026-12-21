// Moteur du jeu. Il tourne uniquement chez l'hôte : les autres envoient des actions
// et reçoivent l'état public + leur carte privée.
(function (root) {
  const MIN = 3, MAX = 20;
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(le|la|les|l|un|une|des|du) /, '');
  function dist(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++)
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  const same = (a, b) => {
    a = norm(a).replace(/ /g, ''); b = norm(b).replace(/ /g, '');
    if (!a) return false;
    return a === b || (b.length >= 5 && dist(a, b) <= (b.length >= 9 ? 2 : 1));
  };
  const shuffle = (a, rnd) => {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };

  class Engine {
    constructor(packs, opts = {}) {
      this.packs = packs;
      this.now = opts.now || Date.now;
      this.rnd = opts.rnd || Math.random;
      this.onchange = opts.onchange || (() => {});
      this.s = opts.saved || {
        players: [], nextId: 1, phase: 'lobby', game: 0, used: [], custom: [],
        cfg: { imps: 0, mode: 'classique', hint: true, jester: false, time: 30, laps: 1, packs: Object.keys(packs), mine: true },
      };
    }
    changed() { this.onchange(); }
    byTok(t) { return this.s.players.find(p => p.tok === t); }
    get(id) { return this.s.players.find(p => p.id === id); }
    alive() { return this.s.players.filter(p => p.inGame && !p.dead); }
    online(p) { return p.host || this.now() - p.seen < 15000; }

    join(tok, name, host) {
      name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Anonyme';
      let p = this.byTok(tok);
      if (p) { p.seen = this.now(); return p; }
      // Même pseudo qu'un joueur déconnecté : on lui rend sa place.
      p = this.s.players.find(q => !this.online(q) && norm(q.name) === norm(name));
      if (p) { p.tok = tok; p.seen = this.now(); this.changed(); return p; }
      if (this.s.players.length >= MAX) return null;
      let n = name, i = 2;
      while (this.s.players.some(q => q.name.toLowerCase() === n.toLowerCase())) n = name.slice(0, 13) + ' ' + i++;
      p = { id: this.s.nextId++, tok, name: n, host: !!host, seen: this.now(), score: 0, inGame: false, dead: false };
      this.s.players.push(p);
      this.changed();
      return p;
    }

    act(tok, m) {
      const p = this.byTok(tok), s = this.s;
      if (!p || !m) return;
      p.seen = this.now();
      const playing = p.inGame && !p.dead;
      switch (m.a) {
        case 'ping': return;
        case 'word': {
          const parts = String(m.v || '').split('/').map(x => x.trim().slice(0, 30)).filter(Boolean).slice(0, 2);
          if (parts.length && s.custom.length < 300 && !s.custom.some(c => same(c[0], parts[0]))) s.custom.push(parts);
          break;
        }
        case 'ready':
          if (s.phase !== 'cards' || !playing) return;
          p.ready = true; this.checkReady(); break;
        case 'said':
          if (s.phase !== 'clues' || s.order[s.turn] !== p.id) return;
          this.nextTurn(); break;
        case 'vote':
          if (s.phase !== 'vote' || !playing) return;
          if (m.v !== 0 && (m.v === p.id || !this.alive().some(q => q.id === m.v))) return;
          p.vote = m.v; this.checkVotes(); break;
        case 'guess':
          if (s.phase !== 'guess' || s.out !== p.id) return;
          this.guess(String(m.v || '').slice(0, 40)); break;
        default:
          if (!p.host) return;
          this.hostAct(m);
      }
      this.changed();
    }

    hostAct(m) {
      const s = this.s;
      if (m.a === 'cfg' && s.phase === 'lobby') {
        for (const k in m.v) if (k in s.cfg) s.cfg[k] = m.v[k];
      } else if (m.a === 'start' && (s.phase === 'lobby' || s.phase === 'end')) this.start();
      else if (m.a === 'lobby') this.toLobby();
      else if (m.a === 'clearWords') s.custom = [];
      else if (m.a === 'kick') {
        const k = this.get(m.v);
        if (!k || k.host) return;
        this.remove(k);
      } else if (m.a === 'next') {
        if (s.phase === 'cards') this.startClues();
        else if (s.phase === 'clues') this.nextTurn();
        else if (s.phase === 'vote') this.endVote();
        else if (s.phase === 'result') this.afterResult();
        else if (s.phase === 'guess') this.guess('');
      }
    }

    remove(k) {
      const s = this.s, wasTurn = s.phase === 'clues' && s.order[s.turn] === k.id;
      const inPlay = k.inGame && !['lobby', 'end'].includes(s.phase);
      if (s.order && s.phase === 'clues') {
        const i = s.order.indexOf(k.id);
        if (i >= 0) {
          // L'ordre contient chaque joueur une fois par tour de table.
          const before = s.order.slice(0, s.turn).filter(x => x === k.id).length;
          s.order = s.order.filter(x => x !== k.id); s.turn -= before;
        }
      }
      s.players = s.players.filter(q => q !== k);
      if (!inPlay) return;
      for (const q of s.players) if (q.vote === k.id) q.vote = null;
      if (s.phase === 'result' || s.phase === 'guess') {
        if (s.out === k.id) { s.out = null; s.phase = 'result'; this.afterResult(); }
        return;
      }
      if (this.checkWin()) return;
      if (wasTurn) { if (s.turn >= s.order.length) this.startVote(); else this.setTimer(s.cfg.time); }
      else if (s.phase === 'cards') this.checkReady();
      else if (s.phase === 'vote') this.checkVotes();
    }

    pool() {
      const s = this.s, c = s.cfg, out = [];
      for (const k of c.packs) for (const w of this.packs[k] || []) out.push({ w, cat: k });
      if (c.mine) for (const w of s.custom) out.push({ w, cat: 'Mots de la voc' });
      return c.mode === 'proche' ? out.filter(x => x.w.length > 1) : out;
    }
    impCount(n) {
      const max = Math.max(1, Math.floor((n - 1) / 2));
      const auto = n >= 13 ? 3 : n >= 7 ? 2 : 1;
      return Math.min(this.s.cfg.imps || auto, max);
    }

    start() {
      const s = this.s, ps = s.players.filter(p => this.online(p));
      s.error = null;
      if (ps.length < MIN) { s.error = `Il faut au moins ${MIN} joueurs connectés.`; return; }
      let pool = this.pool();
      if (!pool.length) { s.error = 'Aucun mot disponible : choisis au moins un thème.'; return; }
      const fresh = pool.filter(x => !s.used.includes(x.w[0]));
      if (fresh.length) pool = fresh; else s.used = [];
      const pick = pool[Math.floor(this.rnd() * pool.length)];
      s.used.push(pick.w[0]);
      const pair = shuffle(pick.w, this.rnd);
      s.word = pair[0]; s.near = pair[1] || null; s.cat = pick.cat;
      s.game++; s.round = 0; s.out = null; s.win = null; s.log = []; s.lastGuess = null; s.guessed = false;
      for (const p of s.players) Object.assign(p, { inGame: false, dead: false, role: null, ready: false, vote: null, gain: 0 });
      const mix = shuffle(ps, this.rnd), n = this.impCount(ps.length);
      mix.forEach((p, i) => { p.inGame = true; p.role = i < n ? 'imp' : 'crew'; });
      if (s.cfg.jester && ps.length >= 5) mix[n].role = 'jester';
      s.imps = n;
      s.phase = 'cards'; this.setTimer(45);
    }
    setTimer(sec) { this.s.end = sec ? this.now() + sec * 1000 : 0; this.s.total = sec; }
    checkReady() { if (this.alive().every(p => p.ready || !this.online(p))) this.startClues(); }
    startClues() {
      const s = this.s;
      s.round++; s.phase = 'clues'; s.out = null; s.turn = 0;
      for (const p of s.players) p.vote = null;
      let one = shuffle(this.alive(), this.rnd);
      // Commencer sans connaître le mot est injouable : l'imposteur ouvre rarement.
      if (s.cfg.mode === 'classique' && one[0].role === 'imp' && this.rnd() < 0.75) {
        const j = one.findIndex(p => p.role !== 'imp'); [one[0], one[j]] = [one[j], one[0]];
      }
      one = one.map(p => p.id);
      s.order = []; for (let i = 0; i < s.cfg.laps; i++) s.order.push(...one);
      this.setTimer(s.cfg.time);
    }
    nextTurn() {
      const s = this.s;
      s.turn++;
      if (s.turn >= s.order.length) this.startVote(); else this.setTimer(s.cfg.time);
    }
    startVote() { this.s.phase = 'vote'; for (const p of this.s.players) p.vote = null; this.setTimer(120); }
    checkVotes() { if (this.alive().every(p => p.vote != null || !this.online(p))) this.endVote(); }
    endVote() {
      const s = this.s, t = {};
      s.votes = this.alive().filter(p => p.vote != null).map(p => [p.id, p.vote]);
      for (const [, v] of s.votes) t[v] = (t[v] || 0) + 1;
      const top = Math.max(0, ...Object.values(t)), first = Object.keys(t).filter(k => t[k] === top);
      s.tie = first.length > 1;
      s.out = first.length === 1 && first[0] !== '0' ? +first[0] : null;
      for (const [a, v] of s.votes) {
        const A = this.get(a), V = this.get(v);
        if (V && V.role === 'imp' && A.role === 'crew') A.gain++;
      }
      const o = this.get(s.out);
      if (o) { o.dead = true; s.log.push(o.id); }
      s.phase = 'result'; this.setTimer(10);
    }
    afterResult() {
      const s = this.s, o = this.get(s.out);
      if (o && o.role === 'jester') return this.finish('jester', o.id);
      if (o && o.role === 'imp' && !s.guessed) { s.phase = 'guess'; this.setTimer(30); return; }
      s.guessed = false;
      if (!this.checkWin()) this.startClues();
    }
    guess(v) {
      const s = this.s;
      s.lastGuess = { id: s.out, v };
      if (same(v, s.word)) return this.finish('imp', s.out, true);
      s.guessed = true; this.afterResult();
    }
    checkWin() {
      const a = this.alive(), i = a.filter(p => p.role === 'imp').length;
      if (!i) { this.finish('crew'); return true; }
      if (i >= a.length - i) { this.finish('imp'); return true; }
      return false;
    }
    finish(win, by, steal) {
      const s = this.s;
      s.win = { side: win, by: by || null, steal: !!steal };
      for (const p of s.players) if (p.inGame) {
        if (p.role === win) p.gain += win === 'crew' ? 2 : win === 'imp' ? 3 : 4;
        p.score += p.gain;
      }
      s.guessed = false; s.phase = 'end'; this.setTimer(0);
    }
    toLobby() {
      const s = this.s;
      s.phase = 'lobby'; s.guessed = false; s.error = null; this.setTimer(0);
      for (const p of s.players) Object.assign(p, { inGame: false, dead: false, role: null, vote: null });
    }
    // Appelé régulièrement : fait avancer les phases dont le temps est écoulé.
    tick() {
      const s = this.s;
      const sig = s.players.map(p => this.online(p)).join();
      if (sig !== this.sig) { this.sig = sig; this.changed(); }
      if (!s.end || this.now() < s.end) return;
      this.hostAct({ a: 'next' }); this.changed();
    }

    view() {
      const s = this.s, over = s.phase === 'end', shown = s.phase === 'result' || s.phase === 'guess';
      return {
        phase: s.phase, game: s.game, round: s.round, cfg: s.cfg, error: s.error, custom: s.custom.length,
        left: s.end ? Math.max(0, s.end - this.now()) : null, total: s.total, imps: s.imps,
        turn: s.phase === 'clues' ? s.turn : null, order: s.phase === 'clues' ? s.order : null,
        out: shown ? s.out : null, tie: s.tie, votes: shown ? s.votes : null,
        win: over ? s.win : null, word: over ? s.word : null, near: over && s.cfg.mode === 'proche' ? s.near : null,
        lastGuess: over ? s.lastGuess : null,
        players: s.players.map(p => ({
          id: p.id, name: p.name, host: p.host, on: this.online(p), score: p.score, inGame: p.inGame, dead: p.dead,
          ready: !!p.ready, voted: p.vote != null, gain: over ? p.gain : 0,
          role: over || p.dead ? p.role : null,
        })),
      };
    }
    card(tok) {
      const p = this.byTok(tok), s = this.s;
      if (!p) return null;
      const c = { id: p.id, game: s.game, vote: p.vote == null ? null : p.vote };
      if (!p.inGame || s.phase === 'lobby') return c;
      c.cat = s.cfg.hint ? s.cat : null;
      if (s.cfg.mode === 'proche') {
        // L'intrus ne sait pas qu'il en est un.
        c.word = p.role === 'imp' ? s.near : s.word;
        c.role = p.role === 'jester' ? 'jester' : 'unknown';
      } else {
        c.role = p.role; c.word = p.role === 'imp' ? null : s.word;
        if (p.role === 'imp') c.mates = s.players.filter(q => q.role === 'imp' && q !== p).map(q => q.name);
      }
      return c;
    }
  }
  const api = { Engine, same, norm };
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(root, api);
})(this);
