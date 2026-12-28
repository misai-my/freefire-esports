/* Free Fire Caster — own pictures for saved matches
   Saved matches keep a copy of the picture link from the day they were saved.
   This swaps those links for the current ones in character/pet/loadout/weapon.json,
   matched by name. It only changes what is shown: it never writes to Supabase. */
(function(){
  'use strict';
  if(window.FFImages) return;

  // In older matches but no longer in the reference files.
  const OLD = {
    skills:[['moco awaken','https://misai-my.github.io/freefire-esports/assets/characters/moco-awaken.webp'],['andrew awaken','https://misai-my.github.io/freefire-esports/assets/characters/andrew-awaken.webp']],
    weapons:[['mini uzi','https://misai-my.github.io/freefire-esports/assets/weapons/mini-uzi.webp']]
  };
  const maps = { skills:new Map(), pets:new Map(), loadouts:new Map(), weapons:new Map() };
  const KIND = { bans:'skills', picks:'skills', passives:'skills', pets:'pets', loadouts:'loadouts', weapons:'weapons' };
  const key = name => String(name || '').trim().toLowerCase();
  let pending = null;

  function use(lists){
    Object.keys(maps).forEach(kind => {
      if(!Array.isArray(lists?.[kind])) return;
      maps[kind] = new Map([...(OLD[kind] || []), ...lists[kind].filter(x => x?.name && x.image_url).map(x => [key(x.name), x.image_url])]);
    });
  }
  // For pages that have not loaded the reference files themselves.
  function ready(){
    if(!pending){
      const get = f => fetch(f, { cache:'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null);
      pending = Promise.all(['character.json','pet.json','loadout.json','weapon.json'].map(get))
        .then(([skills, pets, loadouts, weapons]) => {
          use({ skills, pets, loadouts, weapons });
          if(!skills || !pets || !loadouts) pending = null; // try again next time
        });
    }
    return pending;
  }
  function swap(value, map){
    if(Array.isArray(value)) return value.map(x => swap(x, map));
    if(!value || typeof value !== 'object') return value;
    const url = map.get(key(value.name));
    return url && url !== value.image_url ? { ...value, image_url:url } : value;
  }
  function fix(state){
    if(!state || typeof state !== 'object') return state;
    const out = { ...state };
    Object.keys(KIND).forEach(k => { if(Array.isArray(out[k])) out[k] = swap(out[k], maps[KIND[k]]); });
    return out;
  }
  const fixRecords = rows => (rows || []).map(r => r?.state ? { ...r, state:fix(r.state) } : r);

  window.FFImages = { use, ready, fix, fixRecords };
})();
