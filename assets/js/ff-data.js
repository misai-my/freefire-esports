/* Free Fire Caster — shared match data loader
   - Downloads only the names saved in each match (not the full skill text).
   - Keeps a copy in this browser and fetches only new or edited matches.
   - Corrects known team-name typos in one place (TEAM_NAME_FIXES).
   Read-only: this file never writes to Supabase. */
(function(){
  'use strict';
  if(window.FFData) return;

  // Wrong name -> correct name. Verified from the saved rosters.
  const TEAM_NAME_FIXES = {
    'AVIDA UNITED HORUS': 'AVIDA' // AVD.TAWAN, AVD.LONGKONG, AVD.PABLO, AVD.ANUSIT
  };

  // Entries used in older matches that are no longer in the reference files.
  const LEGACY = {
    skills: [
      { name:'Moco Awaken', skill:'ENIGMAS EYE', image_url:'https://misai-my.github.io/freefire-esports/assets/characters/moco-awaken.webp' },
      { name:'Andrew Awaken', skill:'WOLF PACK', image_url:'https://misai-my.github.io/freefire-esports/assets/characters/andrew-awaken.webp' }
    ],
    weapons: [
      { name:'Mini Uzi', type:'Pistol', image_url:'https://misai-my.github.io/freefire-esports/assets/weapons/mini-uzi.webp' },
      { name:'ParaFAL', type:'Assault Rifle', image_url:'https://misai-my.github.io/freefire-esports/assets/weapons/parafal.webp' }
    ]
  };

  const CACHE_VERSION = 1;
  const PAGE = 1000;
  const LIGHT = ['id','updated_at','match_date','game_number','map','tournament_name',
    'team_left','team_right','team_left_score','team_right_score'];
  const SLOTS = [0,1,2,3,4,5,6,7];
  const TRIO = [0,1,2];

  const SLIM = (() => {
    const c = LIGHT.concat('cards:state->playerCards');
    [0,1].forEach(i => c.push(`b${i}:state->bans->${i}->>name`));
    SLOTS.forEach(i => {
      c.push(`a${i}:state->picks->${i}->>name`, `t${i}:state->pets->${i}->>name`, `l${i}:state->loadouts->${i}->>name`);
      TRIO.forEach(j => c.push(`p${i}${j}:state->passives->${i}->${j}->>name`, `w${i}${j}:state->weapons->${i}->${j}->>name`));
    });
    return c.join(',');
  })();

  const fixTeam = name => TEAM_NAME_FIXES[String(name || '').trim().toUpperCase()] || name;
  const signature = row => JSON.stringify(LIGHT.map(k => row[k] ?? null));

  /* ---------- browser storage (safe to fail: the site just re-downloads) ---------- */
  function openDb(){
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ff-caster', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function kv(mode, run){
    const db = await openDb();
    try{
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', mode);
        const req = run(tx.objectStore('kv'));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    }finally{ db.close(); }
  }
  async function readCache(user){
    try{
      const saved = await kv('readonly', s => s.get('matches'));
      if(saved && saved.version === CACHE_VERSION && saved.user === user) return saved.rows;
    }catch(_e){}
    return [];
  }
  async function writeCache(user, rows){
    try{ await kv('readwrite', s => s.put({ version:CACHE_VERSION, user, rows }, 'matches')); }catch(_e){}
  }
  async function clearCache(){
    try{ await kv('readwrite', s => s.delete('matches')); }catch(_e){}
  }

  /* ---------- Supabase reads ---------- */
  async function readAll(build){
    const rows = [];
    for(let from = 0; ; from += PAGE){
      const { data, error } = await build().range(from, from + PAGE - 1);
      if(error) throw error;
      rows.push(...(data || []));
      if(!data || data.length < PAGE) return rows;
    }
  }
  const readList = client => readAll(() => client.from('draft_records').select(LIGHT.join(',')).order('id'));
  async function readSlim(client, ids){
    const groups = [];
    const size = Math.max(50, Math.ceil(ids.length / 4));
    for(let i = 0; i < ids.length; i += size) groups.push(ids.slice(i, i + size));
    const parts = await Promise.all(groups.map(g =>
      readAll(() => client.from('draft_records').select(SLIM).in('id', g).order('id'))));
    return parts.flat();
  }

  /* ---------- names -> full reference entries ---------- */
  let refPromise = null;
  function references(){
    if(!refPromise){
      const get = f => fetch(f, { cache:'no-cache' }).then(r => {
        if(!r.ok) throw new Error(f + ': ' + r.status);
        return r.json();
      });
      refPromise = Promise.all(['character.json','pet.json','loadout.json','weapon.json'].map(get))
        .then(([skills, pets, loadouts, weapons]) => {
          const index = list => {
            const m = new Map();
            list.forEach(x => { if(x && x.name) m.set(String(x.name).toLowerCase(), x); });
            return m;
          };
          return {
            skills: index([...LEGACY.skills, ...skills]), pets: index(pets),
            loadouts: index(loadouts), weapons: index([...LEGACY.weapons, ...weapons])
          };
        })
        .catch(err => { refPromise = null; throw err; });
    }
    return refPromise;
  }
  function expand(row, ref){
    const find = (map, name) => {
      if(!name) return null;
      const hit = map.get(String(name).toLowerCase());
      return hit ? (hit.name === name ? hit : { ...hit, name }) : { name };
    };
    const slots = (key, map) => {
      const out = SLOTS.map(i => find(map, row[key + i]));
      return out;
    };
    const trios = (key, map) => SLOTS.map(i => TRIO.map(j => find(map, row[key + i + j])));
    const weapons = trios('w', ref.weapons);
    const left = fixTeam(row.team_left), right = fixTeam(row.team_right);
    const out = {};
    LIGHT.forEach(k => { out[k] = row[k]; });
    out.team_left = left;
    out.team_right = right;
    out.state = {
      teamNames: [left, right],
      playerCards: Array.isArray(row.cards) ? row.cards : [],
      bans: [0,1].map(i => find(ref.skills, row['b' + i])),
      picks: slots('a', ref.skills),
      passives: trios('p', ref.skills),
      pets: slots('t', ref.pets),
      loadouts: slots('l', ref.loadouts),
      weapons: weapons.some(t => t.some(Boolean)) ? weapons : []
    };
    return out;
  }
  const newestFirst = (a, b) =>
    String(b.match_date || '').localeCompare(String(a.match_date || '')) || Number(b.id) - Number(a.id);

  /* ---------- public loader ---------- */
  let memory = null;   // { user, stamp, records }
  let busy = null;

  async function sync(client, force){
    const { data } = await client.auth.getSession();
    const user = data?.session?.user?.id;
    if(!user) throw new Error('Please log in again.');

    const [list, saved] = await Promise.all([readList(client), force ? [] : readCache(user)]);
    const stamp = JSON.stringify(list.map(signature));
    if(!force && memory && memory.user === user && memory.stamp === stamp) return memory;

    const have = new Map(saved.map(r => [r.id, r]));
    const need = list.filter(r => !have.has(r.id) || signature(have.get(r.id)) !== signature(r)).map(r => r.id);
    if(need.length) (await readSlim(client, need)).forEach(r => have.set(r.id, r));
    const rows = list.map(r => have.get(r.id)).filter(Boolean);
    if(need.length || rows.length !== saved.length) await writeCache(user, rows);

    const ref = await references();
    memory = { user, stamp, records: rows.map(r => expand(r, ref)).sort(newestFirst) };
    return memory;
  }

  /* Returns every match, newest first. The array is the SAME object when nothing changed. */
  async function loadMatches(client, { force = false } = {}){
    if(busy){
      const pending = await busy.catch(() => null);
      if(pending && !force) return pending.records;
    }
    busy = sync(client, force);
    try{ return (await busy).records; }
    finally{ busy = null; }
  }

  window.FFData = { loadMatches, clearCache, fixTeam };
})();
