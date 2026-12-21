(function () {
  const $ = s => document.querySelector(s), app = $('#app');
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const ss = sessionStorage, ls = localStorage;
  let net, eng, V, C, code, tok, isHost = false, lastState = 0, deadline = 0, drawn = '', flipped = 0, stopped = false;
  let mute = ls.getItem('imp-mute') === '1', prev = {}, busy = false, joinErr = '', worker;

  /* ---------- portraits ---------- */
  const COL = ['#ffc531', '#4fb3bf', '#f08a5d', '#8fbf5a', '#b58be0', '#f2a1b8', '#6d9eeb', '#d9b382', '#5fc49a', '#e8705f'];
  function face(id) {
    const c = COL[id % 10], m = Math.floor(id / 3) % 3, k = id % 4;
    const mouth = ['M14 28q6 5 12 0', 'M14 29h12', 'M14 30q6-5 12 0', 'M17 28a3 3 0 1 0 6 0z'][k];
    const extra = ['', '<path d="M8 13q12-11 24 0l3 1H5z" fill="#1b1512"/>', '<g fill="none" stroke="#1b1512" stroke-width="2"><circle cx="14" cy="19" r="5"/><circle cx="26" cy="19" r="5"/><path d="M19 19h2"/></g>'][m];
    return `<svg class="face" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="${id % 2 ? 11 : 20}" fill="${c}"/><circle cx="14" cy="19" r="2.2"/><circle cx="26" cy="19" r="2.2"/><path d="${mouth}" fill="none" stroke="#1b1512" stroke-width="2.2" stroke-linecap="round"/>${extra}</svg>`;
  }
  const MASK = '<svg class="mask" viewBox="0 0 100 56" aria-hidden="true"><path d="M2 6q48 9 96 0-1 40-28 42-14 0-20-15-6 15-20 15Q3 46 2 6z" fill="#1b1512"/><ellipse cx="28" cy="25" rx="12" ry="8" fill="#fff"/><ellipse cx="72" cy="25" rx="12" ry="8" fill="#fff"/><g class="eye"><circle cx="28" cy="25" r="5"/><circle cx="72" cy="25" r="5"/></g></svg>';

  /* ---------- sons ---------- */
  let ac;
  function beep(...notes) {
    if (mute) return;
    try {
      ac = ac || new AudioContext(); ac.resume();
      notes.forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * .13;
        o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.16, t); g.gain.exponentialRampToValueAtTime(.001, t + .22);
        o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .24);
      });
    } catch (e) {}
  }
  let tt;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); }

  /* ---------- session ---------- */
  function ticker(fn) {
    // Un worker garde le rythme même quand l'onglet est derrière Discord.
    try {
      worker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),500)'])));
      worker.onmessage = fn;
    } catch (e) { setInterval(fn, 500); }
  }
  async function host(name, resume) {
    isHost = true; tok = resume ? resume.tok : Net.token();
    net = await Net.connect(resume && resume.code, ['h'], (t, m) => onHostMsg(m));
    code = net.code;
    eng = new Engine(PACKS, { saved: resume && resume.s, onchange: push });
    eng.join(tok, name, true); enter(name); push();
  }
  async function join(name, c, t) {
    code = c; tok = t || Net.token();
    net = await Net.connect(code, ['s', 'p/' + tok], (topic, m) => topic === 's' ? onState(m) : onCard(m));
    enter(name); lastState = Date.now(); hello();
  }
  function enter(name) {
    ls.setItem('imp-name', name);
    ss.setItem('imp', JSON.stringify({ code, tok, name, host: isHost }));
    history.replaceState(null, '', '#' + code);
    let n = 0;
    ticker(() => {
      if (stopped) return;
      n++;
      if (isHost) { eng.tick(); if (n % 6 === 0) broadcast(); }
      else if (n % 6 === 0) hello();
      clock();
    });
    draw();
  }
  const myName = () => ls.getItem('imp-name') || '';
  function hello() { net.send('h', { t: tok, a: 'ping', n: myName(), c: C ? JSON.stringify(C).length + ':' + C.game : '' }); }

  let queued = false;
  function push() {
    if (queued) return; queued = true;
    queueMicrotask(() => {
      queued = false;
      ss.setItem('imp-eng', JSON.stringify(eng.s));
      onState(eng.view()); onCard(eng.card(tok));
      broadcast(); eng.s.players.forEach(p => p.host || sendCard(p));
    });
  }
  function broadcast() { net.send('s', eng.view()); }
  function sendCard(p) { net.send('p/' + p.tok, eng.card(p.tok)); }
  function onHostMsg(m) {
    if (!m || typeof m.t !== 'string' || m.t === tok || kicked.has(m.t)) return;
    if (!eng.byTok(m.t)) {
      if (m.a !== 'ping') return;
      if (!eng.join(m.t, m.n)) { net.send('p/' + m.t, { full: true }); return; }
    }
    eng.act(m.t, m);
    if (m.a === 'ping') {
      const c = eng.card(m.t);
      if (m.c !== JSON.stringify(c).length + ':' + c.game) sendCard(eng.byTok(m.t));
      eng.tick();
    }
  }
  const kicked = new Set();
  function send(a, v) {
    if (isHost) {
      if (a === 'kick') { const p = eng.get(v); if (p) { kicked.add(p.tok); net.send('p/' + p.tok, { kicked: true }); } }
      eng.act(tok, { a, v });
    } else net.send('h', { t: tok, a, v });
  }
  function onState(s) {
    lastState = Date.now(); V = s;
    deadline = s.left == null ? 0 : Date.now() + s.left;
    const k = s.phase + s.game + '/' + s.round;
    if (prev.k !== k) {
      if (prev.k) ({ cards: () => beep(330, 440, 660), clues: () => beep(520, 520), vote: () => beep(440, 330, 440), result: () => beep(300, 240, 180), end: () => beep(440, 550, 660, 880) }[s.phase] || (() => {}))();
      if (s.phase === 'cards') flipped = 0;
      prev.k = k; prev.turn = null;
    }
    const cur = s.order && s.order[s.turn];
    if (C && s.phase === 'clues' && prev.turn !== s.turn && cur === C.id) beep(660, 880);
    prev.turn = s.turn;
    draw();
  }
  function onCard(c) {
    if (!c) return;
    if (c.kicked || c.full) { stopped = true; net.close(); ss.removeItem('imp'); app.innerHTML = `<div class="home"><div><h1>${c.full ? 'Complet' : 'Dehors !'}</h1><p class="lead">${c.full ? 'Cette partie a déjà 20 joueurs.' : 'L’hôte t’a retiré de la partie.'}</p></div></div>`; return; }
    C = c; draw();
  }

  /* ---------- écrans ---------- */
  const P = id => V.players.find(p => p.id === id) || { id: 0, name: '(parti)' };
  const ROLE = { imp: 'Imposteur', crew: 'Innocent', jester: 'Bouffon' };
  const names = a => a.map(p => esc(p.name)).join(', ');
  const RULES = `<details><summary>Comment on joue ?</summary><ol>
    <li>Tout le monde reçoit le même mot secret, sauf l'imposteur.</li>
    <li>Chacun son tour, dites <b>un seul mot</b> d'indice à l'oral. Trop précis, l'imposteur devine. Trop vague, on te soupçonne.</li>
    <li>Débattez, puis votez. Le plus accusé est éliminé.</li>
    <li>Un imposteur démasqué a 30 secondes pour deviner le mot et voler la victoire.</li>
    <li>S'il reste autant d'imposteurs que d'innocents, les imposteurs gagnent.</li></ol></details>`;

  function home() {
    const c = location.hash.slice(1).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
    const has = c.length === 5;
    const btns = [`<div class="row"><input type="text" id="code" class="code-in" maxlength="5" placeholder="CODE" aria-label="Code de la partie" value="${c}" autocomplete="off"><button class="btn ${has ? 'y' : 'o'}" name="j" ${busy ? 'disabled' : ''}>Rejoindre</button></div>`,
      `<button class="btn ${has ? 'o' : 'y'}" name="h" ${busy ? 'disabled' : ''}>Créer une partie</button>`];
    if (!has) btns.reverse();
    app.innerHTML = `<main class="home"><div>${MASK}<h1>L'Impos&shy;teur</h1><p class="lead">Un mot secret, un menteur dans la voc. Trouvez-le avant qu'il devine.</p></div>
      <form class="panel" id="hf"><label for="name">Ton pseudo</label><input type="text" id="name" maxlength="16" value="${esc(myName())}" autocomplete="off">
      ${btns[0]}<hr>${btns[1]}<p id="err" role="alert"><b>${esc(joinErr)}</b></p>${RULES}</form></main>`;
    $('#hf').onsubmit = async e => {
      e.preventDefault();
      const name = $('#name').value.trim(), b = e.submitter && e.submitter.name || (has ? 'j' : 'h'), cc = $('#code').value.toUpperCase().trim();
      const fail = m => { $('#err').innerHTML = `<b>${esc(m)}</b>`; };
      if (!name) { fail('Mets un pseudo.'); $('#name').focus(); return; }
      if (b === 'j' && !(cc.length === 5 && [...cc].every(x => Net.AB.includes(x)))) { fail('Le code fait 5 lettres (jamais de I, L ou O).'); return; }
      document.querySelectorAll('#hf button').forEach(x => x.disabled = true); fail('Connexion…');
      ls.setItem('imp-name', name);
      try { b === 'j' ? await join(name, cc) : await host(name); }
      catch (x) { isHost = false; document.querySelectorAll('#hf button').forEach(y => y.disabled = false); fail('Impossible de joindre le serveur de relais. Vérifie ta connexion et réessaie.'); }
    };
  }

  const timer = () => V.left == null ? '' : `<div class="row" style="flex-wrap:nowrap"><div class="bar" style="flex:1"><span></span></div><span class="clock"></span></div>`;
  const opt = (k, v, t, on, type = 'radio') => `<label><input type="${type}" name="${k}" value="${esc(v)}" ${on ? 'checked' : ''} ${isHost ? '' : 'disabled'}><span>${esc(t)}</span></label>`;

  function lobby() {
    const c = V.cfg, on = V.players.filter(p => p.on).length;
    const g = (k, t, list) => `<fieldset><legend>${t}</legend><div class="opts">${list.map(([v, l]) => opt(k, v, l, String(c[k]) === String(v))).join('')}</div></fieldset>`;
    return `<h2>${on < 3 ? 'On attend du monde' : 'Prêts à mentir ?'}</h2>
      <p>${on < 3 ? `Envoie le lien dans la voc. Il faut 3 joueurs, vous êtes ${on}.` : isHost ? `Vous êtes ${on}. Lance quand tout le monde est là.` : `Vous êtes ${on}. L'hôte lance la partie.`}</p>
      <div class="row"><button class="btn ${on < 3 ? 'y' : 'o'}" data-a="copy">Copier le lien</button>${isHost ? `<button class="btn ${on < 3 ? 'o' : 'y'}" data-a="start" ${on < 3 ? 'disabled' : ''}>Lancer la partie</button>` : ''}</div>
      ${V.error ? `<p class="warn">${esc(V.error)}</p>` : ''}
      <form id="wf"><label for="w">Ajoute vos propres mots</label><p class="mut">Potes, profs, délires de la voc. Personne ne voit ce que tu mets. ${V.custom ? `<b>${V.custom} dans la boîte.</b>` : ''}</p>
      <div class="row" style="margin-top:6px"><input type="text" id="w" maxlength="60" placeholder="${c.mode === 'proche' ? 'Mot / mot proche' : 'Un mot'}" autocomplete="off"><button class="btn o">Ajouter</button></div></form>
      <div class="set">
      ${g('mode', "L'imposteur", [['classique', 'sait qu’il ment, sans mot'], ['proche', 'reçoit un mot proche, sans le savoir']])}
      ${g('imps', "Nombre d'imposteurs", [[0, 'Auto'], [1, '1'], [2, '2'], [3, '3'], [4, '4']])}
      ${g('time', 'Temps pour donner son indice', [[0, 'Illimité'], [15, '15 s'], [30, '30 s'], [45, '45 s']])}
      ${g('laps', 'Indices avant le vote', [[1, '1 chacun'], [2, '2 chacun']])}
      <fieldset><legend>Options</legend><div class="opts">${opt('hint', '1', 'Montrer le thème du mot', c.hint, 'checkbox')}${opt('jester', '1', 'Bouffon : gagne si on l’élimine (5+)', c.jester, 'checkbox')}${opt('mine', '1', 'Utiliser vos mots', c.mine, 'checkbox')}</div></fieldset>
      <fieldset><legend>Thèmes</legend><div class="opts">${Object.keys(PACKS).map(k => opt('packs', k, k, c.packs.includes(k), 'checkbox')).join('')}</div></fieldset></div>${RULES}`;
  }

  function cards() {
    const r = C.role, wait = V.players.filter(p => p.inGame && p.on && !p.ready), me = P(C.id);
    if (!me.inGame) return watch('Les cartes sont distribuées');
    const back = r === 'imp' ? `<span class="big">Tu es l'imposteur</span><span>${C.cat ? `Thème : <b>${esc(C.cat)}</b>. ` : ''}Écoute, bluffe et devine le mot.</span>${C.mates && C.mates.length ? `<span>Avec toi : <b>${C.mates.map(esc).join(', ')}</b></span>` : ''}`
      : `<span>${r === 'jester' ? 'Tu es le <b>bouffon</b>. Fais-toi éliminer !' : 'Ton mot secret'}</span><span class="big">${esc(C.word || '')}</span>${C.cat ? `<span>Thème : ${esc(C.cat)}</span>` : ''}${r === 'unknown' ? '<span>Et si c’était toi, l’intrus ?</span>' : ''}`;
    return `<h2>Ta carte secrète</h2><p>${V.imps > 1 ? `Il y a <b>${V.imps} imposteurs</b> dans la voc.` : 'Il y a <b>1 imposteur</b> dans la voc.'} Attention si tu partages ton écran.</p>${timer()}
      <button class="flip ${flipped ? 'on' : ''}" data-a="flip" aria-label="${flipped ? 'Cacher' : 'Retourner'} la carte"><span class="in"><span class="f a">${MASK}<b>Appuie pour regarder</b></span><span class="f b ${r}">${flipped ? back : ''}</span></span></button>
      ${me.ready ? `<p>On attend ${names(wait)}.</p>` : `<button class="btn y" data-a="ready" ${flipped ? '' : 'disabled'}>J'ai vu, je suis prêt</button>`}${skip('Commencer sans attendre')}`;
  }
  const skip = t => isHost ? `<div class="host row"><button class="btn o" data-a="next">${t}</button><button class="btn o" data-a="lobby">Arrêter la partie</button></div>` : '';
  const watch = t => `<h2>${t}</h2><p>Tu regardes cette partie. Tu joueras la prochaine.</p>${timer()}${skip('Passer')}`;

  function clues() {
    const id = V.order[V.turn], p = P(id), mine = id === C.id, rest = V.order.slice(V.turn + 1);
    return `${timer()}<div class="speak">${face(id)}<div><p>Indice ${V.turn + 1} sur ${V.order.length}, manche ${V.round}</p><h2>${mine ? 'À toi de parler !' : esc(p.name)}</h2><p>${mine ? 'Dis un seul mot à l’oral, ni trop clair, ni trop flou.' : 'donne son indice dans la voc.'}</p></div></div>
      ${mine ? '<button class="btn y" data-a="said">C’est dit, au suivant</button>' : ''}
      ${rest.length ? `<div class="next"><span>Ensuite :</span>${rest.map(i => `<span title="${esc(P(i).name)}">${face(i)}</span>`).join('')}</div>` : '<p>Dernier indice avant le vote.</p>'}${skip('Passer ce joueur')}`;
  }
  function vote() {
    const me = P(C.id), can = me.inGame && !me.dead, al = V.players.filter(p => p.inGame && !p.dead), n = al.filter(p => p.voted).length;
    return `<h2>Qui ment ?</h2><p>Débattez, puis ${can ? 'accuse quelqu’un. Tu peux changer tant que tout le monde n’a pas voté.' : 'laisse les survivants voter.'} <b>${n} sur ${al.length} ont voté.</b></p>${timer()}
      <div class="vote">${al.map(p => `<button data-a="vote" data-v="${p.id}" aria-pressed="${C.vote === p.id}" ${!can || p.id === C.id ? 'disabled' : ''}>${face(p.id)}<span>${esc(p.name)}</span></button>`).join('')}</div>
      ${can ? `<button class="btn o" data-a="vote" data-v="0">${C.vote === 0 ? '✓ Vote blanc' : 'Voter blanc'}</button>` : ''}${skip('Clore le vote')}`;
  }
  function votesList() {
    const by = {};
    (V.votes || []).forEach(([a, v]) => (by[v] = by[v] || []).push(a));
    return `<ul class="votes">${Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([v, l]) => `<li><b>${+v ? esc(P(+v).name) : 'Blanc'} : ${l.length}</b>${l.map(i => `<span title="${esc(P(i).name)}">${face(i)}</span>`).join('')}</li>`).join('') || '<li>Personne n’a voté.</li>'}</ul>`;
  }
  function result() {
    const o = V.out && P(V.out);
    return `${timer()}${o ? `<div class="speak">${face(o.id)}<div><h2>${esc(o.name)} est éliminé·e</h2></div></div><div><span class="stamp ${o.role === 'crew' ? 'ok' : ''}">${ROLE[o.role] || ''}</span></div><p>${o.role === 'crew' ? 'Raté. Le menteur est toujours là.' : o.role === 'imp' ? 'Bien vu ! Il lui reste une chance : deviner le mot.' : 'C’était exactement son plan.'}</p>`
      : `<h2>Personne ne sort</h2><p>${V.tie ? 'Égalité parfaite.' : 'Le vote blanc l’emporte.'} On refait un tour d’indices.</p>`}${votesList()}${skip('Continuer')}`;
  }
  function guess() {
    const o = P(V.out), me = V.out === C.id;
    return `${timer()}<div class="speak">${face(o.id)}<div><h2>${me ? 'Quel était le mot ?' : `${esc(o.name)} tente de deviner`}</h2><p>${me ? 'Trouve-le et tu voles la victoire. Un seul essai.' : 'Ne soufflez rien !'}</p></div></div>
      ${me ? '<form id="gf" class="row"><input type="text" id="g" maxlength="40" aria-label="Ton mot" autocomplete="off"><button class="btn y">Valider</button></form>' : ''}${skip('Passer')}`;
  }
  function end() {
    const w = V.win, by = w.by && P(w.by), G = V.lastGuess;
    const t = w.side === 'crew' ? 'Les innocents gagnent' : w.side === 'jester' ? `${esc(by.name)} vous a bien eus` : V.imps > 1 ? 'Les imposteurs gagnent' : 'L’imposteur gagne';
    const s = w.side === 'jester' ? 'Le bouffon voulait être éliminé.' : w.steal ? `${esc(by.name)} a deviné le mot au dernier moment !` : w.side === 'crew' ? (G && G.v ? `Dernière tentative : « ${esc(G.v)} ». Raté.` : 'Tous les menteurs sont démasqués.') : 'Il ne reste plus assez d’innocents pour voter.';
    return `<h2>${t}</h2><p>${s}</p><div class="words"><div>Le mot<div class="big">${esc(V.word)}</div></div>${V.near ? `<div>Mot de l'intrus<div class="big">${esc(V.near)}</div></div>` : ''}</div>
      <ul class="res">${V.players.filter(p => p.inGame).sort((a, b) => b.gain - a.gain).map(p => `<li>${face(p.id)}<span><b>${esc(p.name)}</b><span class="tag ${p.role}">${ROLE[p.role]}</span></span><span class="st">+${p.gain}</span></li>`).join('')}</ul>
      ${isHost ? '<div class="host row"><button class="btn y" data-a="start">Rejouer</button><button class="btn o" data-a="lobby">Changer les réglages</button></div>' : '<p class="host">L’hôte relance quand vous êtes prêts.</p>'}${V.error ? `<p class="warn">${esc(V.error)}</p>` : ''}`;
  }

  function side() {
    const cur = V.order && V.order[V.turn], ph = V.phase;
    const list = V.players.slice().sort((a, b) => b.score - a.score || a.id - b.id);
    const memo = !['lobby', 'cards', 'end'].includes(ph) && P(C.id).inGame ? `<div class="memo">${C.role === 'imp' ? `<p>Tu es</p><strong>l'imposteur</strong>` : `<p>Ton mot${C.role === 'jester' ? ' (bouffon)' : ''}</p><strong>${esc(C.word || '')}</strong>`}${C.cat ? `<p class="mut">Thème : ${esc(C.cat)}</p>` : ''}</div>` : '';
    return `<h3>${V.players.length} joueur${V.players.length > 1 ? 's' : ''}</h3><ul class="list">${list.map(p => {
      const st = !p.on ? 'déco' : p.dead && ph !== 'end' ? 'éliminé·e' : ph === 'cards' && p.inGame ? (p.ready ? 'prêt·e' : '…') : ph === 'vote' && p.voted ? 'a voté' : p.id === cur ? 'parle' : p.score + ' pt' + (p.score > 1 ? 's' : '');
      return `<li class="${p.id === cur ? 'now' : ''} ${p.on ? '' : 'off'} ${p.dead ? 'dead' : ''}">${face(p.id)}<span class="nm">${esc(p.name)}${p.id === C.id ? ' (toi)' : ''}</span><span class="st">${st}</span>${isHost && !p.host ? `<button data-a="kick" data-v="${p.id}" aria-label="Retirer ${esc(p.name)}" title="Retirer">✕</button>` : ''}</li>`;
    }).join('')}</ul>${memo}`;
  }

  function draw() {
    if (!net || stopped) return;
    if (!V || !C) { if (drawn !== 'w') { drawn = 'w'; app.innerHTML = `<main class="home"><div>${MASK}<h1>Partie ${esc(code)}</h1><p class="lead" id="wait">On cherche l'hôte…</p></div></main>`; } return; }
    const html = `<header class="top"><b>L'Imposteur</b><button class="pill" data-a="copy" title="Copier le lien">Code <i>${code}</i></button><button class="pill" data-a="mute">Son ${mute ? 'off' : 'on'}</button></header><div id="lost"></div>
      <div class="game"><main class="panel stage">${({ lobby, cards, clues, vote, result, guess, end })[V.phase]()}</main><aside class="panel side">${side()}</aside></div>`;
    if (html === drawn) return clock();
    // On garde la saisie, le focus et les volets ouverts d'un rendu à l'autre.
    const f = document.activeElement, keep = {}, op = !!$('#app details[open]');
    document.querySelectorAll('#app input[type=text]').forEach(i => keep[i.id] = i.value);
    const sel = f && f.id && f.selectionStart, fa = f && f.dataset && f.dataset.a, fv = f && f.dataset && f.dataset.v, fn = f && f.name, fval = f && f.value;
    drawn = html; app.innerHTML = html;
    for (const k in keep) if ($('#' + k)) $('#' + k).value = keep[k];
    if (op && $('#app details')) $('#app details').open = true;
    let nf = null;
    if (f && f.id) nf = document.getElementById(f.id);
    else if (fa) nf = [...document.querySelectorAll(`[data-a="${fa}"]`)].find(x => x.dataset.v === fv);
    else if (fn) nf = [...document.querySelectorAll(`input[name="${fn}"]`)].find(x => x.value === fval);
    if (nf) { nf.focus({ preventScroll: true }); if (sel != null && nf.setSelectionRange && nf.type === 'text') nf.setSelectionRange(sel, sel); }
    else if (V.phase === 'guess' && $('#g')) $('#g').focus();
    clock();
  }
  let lastSec;
  function clock() {
    const c = $('.clock');
    if (c && deadline) {
      const l = Math.max(0, deadline - Date.now()), s = Math.ceil(l / 1000);
      c.textContent = s + ' s'; $('.bar span').style.transform = `scaleX(${Math.min(1, l / (V.total * 1000))})`;
      $('.bar').classList.toggle('hot', s <= 5);
      if (s !== lastSec && s <= 5 && s > 0 && V.phase === 'clues' && V.order[V.turn] === C.id) beep(900);
      lastSec = s;
    }
    const gone = Date.now() - lastState > 12000, off = net && !net.client.connected, L = $('#lost'), W = $('#wait');
    const m = off ? 'Connexion perdue, on réessaie…' : !isHost && gone ? 'L’hôte ne répond plus. La partie reprendra quand il reviendra.' : '';
    if (L && L.textContent !== m) L.innerHTML = m && `<p class="warn">${m}</p>`;
    if (W && gone) W.textContent = 'Pas de réponse. Vérifie le code, ou demande à l’hôte de garder sa page ouverte.';
  }

  app.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    const a = b.dataset.a, v = b.dataset.v;
    if (a === 'copy') {
      const u = location.origin + location.pathname + '#' + code;
      navigator.clipboard.writeText(u).then(() => toast('Lien copié, colle-le dans Discord'), () => prompt('Copie ce lien :', u));
    } else if (a === 'mute') { mute = !mute; ls.setItem('imp-mute', mute ? '1' : '0'); draw(); }
    else if (a === 'flip') { flipped = flipped ? 0 : 1; draw(); const n = $('.flip'); n.classList.toggle('on', !flipped); n.offsetWidth; n.classList.toggle('on', !!flipped); }
    else if (a === 'vote') { C.vote = +v; send('vote', +v); draw(); }
    else if (a === 'kick') { if (confirm(`Retirer ${P(+v).name} de la partie ?`)) send('kick', +v); }
    else if (a === 'lobby' && V.phase !== 'end') { if (confirm('Arrêter la partie en cours ?')) send(a); }
    else send(a);
  });
  app.addEventListener('submit', e => {
    if (e.target.id === 'wf') { e.preventDefault(); const v = $('#w').value.trim(); if (v) { send('word', v); $('#w').value = ''; toast('Mot ajouté'); } }
    if (e.target.id === 'gf') { e.preventDefault(); const v = $('#g').value.trim(); if (v) send('guess', v); }
  });
  app.addEventListener('change', e => {
    const i = e.target; if (!isHost || !i.closest('.opts')) return;
    const k = i.name, c = V.cfg;
    send('cfg', { [k]: k === 'packs' ? [...document.querySelectorAll('[name=packs]:checked')].map(x => x.value) : i.type === 'checkbox' ? i.checked : typeof c[k] === 'number' ? +i.value : i.value });
  });
  addEventListener('beforeunload', e => { if (isHost && V && !stopped && V.players.length > 1) e.preventDefault(); });

  /* ---------- démarrage, ou reprise après un rechargement ---------- */
  (async () => {
    let o = null; try { o = JSON.parse(ss.getItem('imp')); } catch (e) {}
    if (o && (!location.hash || location.hash === '#' + o.code)) {
      app.innerHTML = '<main class="home"><h1>On revient…</h1></main>';
      try {
        if (o.host) await host(o.name, { code: o.code, tok: o.tok, s: JSON.parse(ss.getItem('imp-eng')) });
        else await join(o.name, o.code, o.tok);
        return;
      } catch (e) { isHost = false; net = null; joinErr = 'La reconnexion a échoué. Réessaie.'; }
    }
    home();
  })();
})();
