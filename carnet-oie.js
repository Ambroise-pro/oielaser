'use strict';

// Liaison du Jeu de l'oie Laser Run avec le « Carnet de bord EPS ».
// Actif uniquement quand l'application est ouverte dans le carnet (Carnet.embedded) et côté professeur :
// - le professeur associe chaque prénom saisi par les élèves à un élève présent de sa classe ;
// - les résultats (points, tirs, case atteinte…) partent automatiquement dans les fiches, et sont mis à jour à chaque changement.
window.CarnetOie = (() => {
  if (!window.Carnet || !Carnet.embedded) return {afterRender() {}, changed() {}};

  let ctx = null;          // contexte du carnet (classe, date, élèves présents)
  let loading = false;
  let status = 'Connexion au carnet…';
  let timer = null;
  let sending = false;
  let again = false;
  const tried = new Set(); // membres pour lesquels une association automatique a déjà été tentée

  const plain = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const memberKey = (team, index) => `${team.id}_${index}`;
  const links = () => gameData?.carnetLinks || {};
  const students = () => ctx?.students.filter(student => student.present) || [];

  async function load() {
    if (loading) return;
    loading = true;
    try {
      ctx = await Carnet.context();
      status = ctx.attendanceSaved ? '' : 'L’appel du jour n’est pas enregistré dans le carnet : tous les élèves sont comptés présents.';
    } catch (error) {
      status = 'Carnet : ' + error.message;
    }
    loading = false;
    autoLink();
    paint();
    schedule();
  }

  // Un prénom saisi par les élèves est relié à l'élève de la classe s'il n'y a pas d'ambiguïté.
  function suggest(name) {
    const wanted = plain(name);
    if (!wanted) return null;
    const used = new Set(Object.values(links()));
    const free = students().filter(student => !used.has(student.id));
    const exact = free.filter(student => plain(student.name) === wanted);
    if (exact.length === 1) return exact[0].id;
    const byWord = free.filter(student => plain(student.name).split(' ').includes(wanted));
    if (byWord.length === 1) return byWord[0].id;
    const byStart = free.filter(student => plain(student.name).split(' ').some(word => word.length >= 3 && wanted.length >= 3 && (word.startsWith(wanted) || wanted.startsWith(word))));
    return byStart.length === 1 ? byStart[0].id : null;
  }

  function autoLink() {
    if (!ctx || !gameData || gameData.teacherId !== userId) return;
    const update = {};
    for (const team of gameData.teams || []) {
      team.members.forEach((member, index) => {
        const key = memberKey(team, index);
        if (links()[key] || tried.has(key)) return;
        tried.add(key);
        const id = suggest(member.name);
        if (id && !Object.values(update).includes(id)) update[`carnetLinks.${key}`] = id;
      });
    }
    if (Object.keys(update).length) db.collection('games').doc(gameId).update(update).catch(() => {});
  }

  async function setLink(key, studentId) {
    const value = studentId || firebase.firestore.FieldValue.delete();
    try { await db.collection('games').doc(gameId).update({[`carnetLinks.${key}`]: value}); }
    catch { showMessage('Association impossible pour le moment.'); }
  }

  // ----- Interface -----

  function paint() {
    const box = document.getElementById('carnet-oie');
    if (!box || !gameData) return;
    const taken = new Set(Object.values(links()));
    const rows = [];
    for (const team of gameData.teams || []) {
      team.members.forEach((member, index) => {
        const key = memberKey(team, index);
        const current = links()[key] || '';
        const options = students().map(student => {
          const disabled = taken.has(student.id) && student.id !== current;
          return `<option value="${esc(student.id)}"${student.id === current ? ' selected' : ''}${disabled ? ' disabled' : ''}>${esc(student.name)}${disabled ? ' (déjà associé)' : ''}</option>`;
        }).join('');
        const orphan = current && !students().some(student => student.id === current)
          ? `<option value="${esc(current)}" selected>Élève absent ou retiré de l’appel</option>` : '';
        rows.push(`<li class="flex items-center gap-2 py-1"><span class="w-1/2 text-sm"><strong>${esc(member.name)}</strong> <span class="text-stone-500">· ${esc(team.name)}</span></span>
          <select data-key="${esc(key)}" class="w-1/2 rounded-md border-stone-300 p-1 text-sm ${current ? '' : 'bg-amber-50'}"><option value="">— Non associé —</option>${orphan}${options}</select></li>`);
      });
    }
    const linked = Object.keys(links()).length;
    box.innerHTML = `<div class="flex items-center justify-between mb-2">
        <h3 class="text-2xl font-bold">Carnet de bord</h3>
        <span class="text-sm text-stone-600">${esc(ctx ? ctx.class.name : '')}</span></div>
      <p class="text-sm text-stone-600 mb-2">Associe chaque prénom saisi par les élèves à un élève présent de ta classe. Les résultats partent seuls dans leurs fiches, à chaque changement.</p>
      ${rows.length ? `<ul class="divide-y divide-stone-100">${rows.join('')}</ul>` : '<p class="text-stone-500">Les élèves apparaîtront ici quand ils auront créé leur équipe.</p>'}
      <p id="carnet-oie-status" class="text-xs text-stone-600 mt-3" role="status">${esc(status)}</p>
      <div class="flex gap-2 mt-2">
        <button id="carnet-oie-refresh" class="bg-stone-200 hover:bg-stone-300 rounded-lg px-3 py-1 text-sm" type="button">Actualiser l’appel</button>
        <button id="carnet-oie-send" class="bg-stone-200 hover:bg-stone-300 rounded-lg px-3 py-1 text-sm" type="button">Renvoyer maintenant</button>
        <button id="carnet-oie-back" class="bg-stone-200 hover:bg-stone-300 rounded-lg px-3 py-1 text-sm ml-auto" type="button">← Retour au carnet</button>
      </div>`;
    box.querySelectorAll('select[data-key]').forEach(select => { select.onchange = () => setLink(select.dataset.key, select.value); });
    box.querySelector('#carnet-oie-refresh').onclick = load;
    box.querySelector('#carnet-oie-send').onclick = () => send(true);
    box.querySelector('#carnet-oie-back').onclick = () => Carnet.close();
    box.dataset.linked = linked;
  }

  function setStatus(text) {
    status = text;
    const node = document.getElementById('carnet-oie-status');
    if (node) node.textContent = text;
  }

  // ----- Envoi automatique -----

  function entries() {
    const present = new Map(students().map(student => [student.id, student]));
    const size = gameData.boardSize || 64;
    const out = [];
    const seen = new Set();
    for (const team of gameData.teams || []) {
      const times = team.turnTimes || [];
      const average = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0;
      team.members.forEach((member, index) => {
        const studentId = links()[memberKey(team, index)];
        if (!studentId || !present.has(studentId) || seen.has(studentId)) return;
        seen.add(studentId);
        const points = member.totalPoints || 0;
        const shots = member.arrowsShot || 0;
        const finished = (team.position || 1) >= size;
        const mate = team.members.filter((_, i) => i !== index).map(m => m.name).join(', ');
        out.push({
          studentId,
          summary: `${finished ? 'Arrivée' : 'Case ' + team.position + '/' + size} · ${points} pt${points > 1 ? 's' : ''} sur ${shots} tir${shots > 1 ? 's' : ''}${gameData.status === 'playing' ? ' · en cours' : ''}`,
          badges: [finished ? 'Arrivée' : `Case ${team.position}`, `${points} pts`, shots ? `${Math.round(points / shots * 100)} % réussite` : ''].filter(Boolean),
          details: [
            {group: 'Tirs', label: 'Points marqués', value: String(points)},
            {group: 'Tirs', label: 'Tirs effectués', value: String(shots)},
            {group: 'Tirs', label: 'Moyenne', value: shots ? (points / shots).toFixed(2) : '—'},
            {group: 'Équipe', label: 'Équipe', value: team.name},
            {group: 'Équipe', label: 'Coéquipier', value: mate || '—'},
            {group: 'Équipe', label: 'Case atteinte', value: `${team.position}/${size}`},
            {group: 'Équipe', label: 'Pénalités reçues', value: String(team.penaltiesReceived || 0)},
            {group: 'Équipe', label: 'Temps moyen par tour (s)', value: String(average)},
          ],
        });
      });
    }
    return out;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => send(false), 800);
  }

  async function send(manual) {
    if (!ctx || !gameData || gameData.teacherId !== userId) return;
    if (sending) { again = true; return; }
    const list = entries();
    if (!list.length) { if (manual) setStatus('Associe d’abord au moins un élève.'); return; }
    sending = true;
    try {
      await Carnet.saveSession({
        id: `oie-${gameId}`, title: 'Jeu de l’oie Laser Run', activity: 'Laser Run', date: ctx.date, entries: list,
      });
      const time = new Date().toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'});
      setStatus(`✓ Carnet à jour · ${list.length} élève${list.length > 1 ? 's' : ''} · ${time}`);
    } catch (error) {
      setStatus('⚠️ Envoi impossible : ' + error.message);
    }
    sending = false;
    if (again) { again = false; schedule(); }
  }

  // ----- Points d'accroche -----

  function afterRender(page) {
    if (page !== 'teacherSetup' && page !== 'teacherGame') return;
    const anchor = document.getElementById('teams-list') || document.getElementById('game-teams-list');
    const card = anchor?.closest('.bg-white');
    if (!card) return;
    document.querySelectorAll('#carnet-oie').forEach(node => node.remove());
    const box = document.createElement('div');
    box.id = 'carnet-oie';
    box.className = 'bg-white p-6 rounded-xl shadow-lg w-full mb-6';
    card.after(box);
    if (!ctx && !loading) load(); else paint();
  }

  function changed() {
    if (!ctx) return;
    autoLink();
    schedule();
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  return {afterRender, changed};
})();
