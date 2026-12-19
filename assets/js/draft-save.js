/* Free Fire Caster — safe draft saving (used by both CS Draft pages)
   Rule: a saved game is only changed when it is clearly the same game, or when
   the person picks "Update". A different game is never silently replaced.

   The database allows one row per date + game number + left team + right team.
   So when the same teams play a second series that day, the second game is stored
   with the sides swapped (teams, scores, bans, players and picks move together). */
(function(){
  'use strict';
  if(window.FFDraftSave) return;

  const TABLE = 'draft_records';
  const COLUMNS = 'id,match_date,game_number,map,tournament_name,team_left,team_right,team_left_score,team_right_score,updated_at,state';
  const PER_PLAYER = ['picks','passives','pets','loadouts','weapons','playerCards'];
  const TEAM_NAME_FIXES = { 'AVIDA UNITED HORUS':'AVIDA' };
  let openId = null; // the saved game this tab last loaded or saved

  const copy = v => JSON.parse(JSON.stringify(v));
  const fixTeam = n => TEAM_NAME_FIXES[String(n || '').trim().toUpperCase()] || n;
  const nameOf = x => typeof x === 'string' ? x : (x && x.name) || '';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  // Board slots: left team 0-3, right team 7-4. Reversing all eight swaps the sides.
  function swapSides(row){
    const out = copy(row);
    out.team_left = row.team_right;
    out.team_right = row.team_left;
    out.team_left_score = row.team_right_score;
    out.team_right_score = row.team_left_score;
    const s = out.state;
    if(s){
      PER_PLAYER.forEach(k => { if(Array.isArray(s[k]) && s[k].length === 8) s[k].reverse(); });
      ['bans','teamNames'].forEach(k => { if(Array.isArray(s[k]) && s[k].length === 2) s[k].reverse(); });
      const left = s.teamLeftScore;
      s.teamLeftScore = s.teamRightScore;
      s.teamRightScore = left;
    }
    return out;
  }

  function comparePicks(a, b){
    const x = (a.state?.picks || []).map(nameOf), y = (b.state?.picks || []).map(nameOf);
    let both = 0, different = 0;
    for(let i = 0; i < 8; i++){
      if(!x[i] || !y[i]) continue;
      both++;
      if(x[i] !== y[i]) different++;
    }
    return { both, different };
  }

  // Both rows must be the same way round (same team on the left).
  function isSameGame(saved, next){
    if(saved.map !== next.map) return false;
    const { both, different } = comparePicks(saved, next);
    if(saved.id === openId) return different <= 3;
    return both >= 4 && different <= 2;
  }

  async function findSaved(client, p){
    const find = (left, right) => client.from(TABLE).select(COLUMNS)
      .eq('match_date', p.match_date).eq('game_number', p.game_number)
      .eq('team_left', left).eq('team_right', right).maybeSingle();
    const [direct, swapped] = await Promise.all([find(p.team_left, p.team_right), find(p.team_right, p.team_left)]);
    if(direct.error) throw direct.error;
    if(swapped.error) throw swapped.error;
    return { direct:direct.data, swapped:p.team_left === p.team_right ? null : swapped.data };
  }

  async function update(client, id, payload){
    const { data, error } = await client.from(TABLE).update(payload).eq('id', id).select('id');
    if(error) throw error;
    if(!data || data.length !== 1) throw new Error('That saved game could not be updated. Nothing was changed.');
    openId = id;
    return { status:'updated', id };
  }
  async function insert(client, payload, swapped){
    // insert, never upsert: if the slot is taken the database refuses and nothing is replaced.
    const { data, error } = await client.from(TABLE).insert(payload).select('id').single();
    if(error){
      if(error.code === '23505') throw new Error('Another game was just saved in this slot, so nothing was replaced. Press Save again to choose what to do.');
      throw error;
    }
    openId = data.id;
    return { status:'created', id:data.id, swapped };
  }

  function injectStyles(){
    if(document.getElementById('ffDraftSaveStyles')) return;
    const st = document.createElement('style');
    st.id = 'ffDraftSaveStyles';
    st.textContent = `
      .ffds-back{position:fixed;inset:0;z-index:2147483600;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.66);overflow:auto;font-family:Roboto,system-ui,sans-serif;}
      .ffds-card{box-sizing:border-box;width:min(560px,100%);padding:22px;border-radius:18px;border:1px solid #3a4763;background:#131a2a;color:#f4f6ff;text-align:left;}
      .ffds-card h2{margin:0 0 8px;font-size:1.2rem;color:#ffbd59;}
      .ffds-card p{margin:0 0 14px;line-height:1.5;color:#dfe5f7;}
      .ffds-games{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:16px;}
      .ffds-game{padding:12px;border-radius:12px;border:1px solid #34415e;background:#1b2438;line-height:1.5;font-size:.92rem;color:#f4f6ff;overflow-wrap:anywhere;}
      .ffds-game b{display:block;color:#ffbd59;}
      .ffds-btns{display:grid;gap:8px;}
      .ffds-card .ffds-btns button{width:100%;margin:0;padding:12px 14px;border-radius:12px;border:1px solid #46557a;background:#222d45!important;color:#f4f6ff!important;font:700 .95rem Roboto,system-ui,sans-serif;text-align:left;cursor:pointer;}
      .ffds-card .ffds-btns button small{display:block;margin-top:3px;font-weight:400;color:inherit!important;opacity:.85;}
      .ffds-card .ffds-btns button[data-do="new"]{background:#ffbd59!important;border-color:#ffbd59;color:#111827!important;}
      .ffds-card .ffds-btns button:focus-visible{outline:3px solid #4dd3ff;outline-offset:2px;}`;
    document.head.appendChild(st);
  }
  function describe(title, r){
    const picks = (r.state?.picks || []).map(nameOf).filter(Boolean);
    return `<div class="ffds-game"><b>${esc(title)}</b>${esc(r.team_left)} ${esc(r.team_left_score)} – ${esc(r.team_right_score)} ${esc(r.team_right)}<br>${esc(r.map)}<br>${picks.length ? esc(picks.join(', ')) : 'No picks yet'}</div>`;
  }
  function ask(saved, next, canAddNew){
    injectStyles();
    return new Promise(resolve => {
      const before = document.activeElement;
      const back = document.createElement('div');
      back.className = 'ffds-back';
      back.innerHTML = `<div class="ffds-card" role="dialog" aria-modal="true" aria-labelledby="ffdsTitle">
        <h2 id="ffdsTitle">Game ${esc(next.game_number)} is already saved</h2>
        <p>These teams already have a Game ${esc(next.game_number)} on ${esc(next.match_date)}, and it looks like a different game.</p>
        <div class="ffds-games">${describe('Already saved', saved)}${describe('On your board now', next)}</div>
        <div class="ffds-btns">
          ${canAddNew ? '<button type="button" data-do="new">Save as a new series<small>Keeps both games. The sides are swapped in the saved copy so both can fit.</small></button>' : '<p>Two series are already saved for these teams today, so a third cannot be added under this game number.</p>'}
          <button type="button" data-do="update">Update the saved game<small>Replaces the saved game with what is on your board.</small></button>
          <button type="button" data-do="cancel">Cancel<small>Saves nothing.</small></button>
        </div></div>`;
      const done = choice => {
        document.removeEventListener('keydown', onKey, true);
        back.remove();
        before?.focus?.();
        resolve(choice);
      };
      const onKey = e => {
        if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); done('cancel'); return; }
        if(e.key !== 'Tab') return;
        const items = [...back.querySelectorAll('button')], at = items.indexOf(document.activeElement);
        e.preventDefault(); e.stopPropagation();
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      };
      back.addEventListener('click', e => {
        const b = e.target.closest('button[data-do]');
        if(b) done(b.dataset.do);
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      back.querySelector(canAddNew ? '[data-do="new"]' : '[data-do="cancel"]').focus();
    });
  }

  let saving = false;
  /* Returns { status:'created' | 'updated' | 'cancelled' | 'busy', id, swapped } */
  async function save(client, payload){
    if(saving) return { status:'busy' };
    saving = true;
    try{
      const p = copy(payload);
      p.team_left = fixTeam(p.team_left);
      p.team_right = fixTeam(p.team_right);
      if(Array.isArray(p.state?.teamNames)) p.state.teamNames = p.state.teamNames.map(fixTeam);

      const { direct, swapped } = await findSaved(client, p);
      const flipped = swapSides(p);
      if(direct && isSameGame(direct, p)) return await update(client, direct.id, p);
      if(swapped && isSameGame(swapped, flipped)) return await update(client, swapped.id, flipped);
      if(!direct) return await insert(client, p, false);

      const choice = await ask(direct, p, !swapped);
      if(choice === 'update') return await update(client, direct.id, p);
      if(choice === 'new') return await insert(client, flipped, true);
      return { status:'cancelled' };
    }finally{ saving = false; }
  }

  function message(result){
    if(result.status === 'busy') return '';
    if(result.status === 'cancelled') return 'Nothing was saved. Your saved games are unchanged.';
    if(result.status === 'updated') return '✅ Saved game updated.';
    return result.swapped ? '✅ Saved as a new series. The earlier game is still there.' : '✅ New game saved.';
  }

  window.FFDraftSave = { save, message, swapSides, fixTeam, opened(id){ openId = id ?? null; } };
})();
