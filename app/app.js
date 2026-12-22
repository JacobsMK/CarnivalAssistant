(() => {
  'use strict';
  const D = window.CARNIVAL_DATA;
  const I = D.items;
  const A = D.antiques;
  const BY_ID = Object.fromEntries(A.map(a => [a.id, a]));
  // В событии Scepter не превращается в стандартный Blessing: в 49 финалах
  // OpenDota Scepter встречается 48 раз, Blessing — ни разу. Эти апгрейды
  // общей Dota в графе эволюций не показываем.
  const EVO_EXCLUDED = new Set(['item_ultimate_scepter_2', 'item_ultimate_scepter_roshan']);
  // Сборка build 7045: записи каталога с ItemPurchasable=0 или IsObsolete=1.
  // Оставляем их в каталоге для истории, но не предлагаем как цель/улучшение.
  const UNAVAILABLE_ITEM_IDS = new Set([
    'item_aghanims_shard_roshan', 'item_caster_rapier', 'item_cheese', 'item_cornucopia',
    'item_courier', 'item_eternal_shroud', 'item_flying_courier', 'item_helm_of_the_overlord',
    'item_javelin', 'item_pocket_roshan', 'item_refresher_shard', 'item_royale_with_cheese',
    'item_stout_shield', 'item_tango_single', 'item_tome_of_knowledge', 'item_trident',
    'item_ultimate_scepter_roshan', 'item_ward_dispenser'
  ]);
  // В каталоге есть исторические записи с циклом или отсутствующим компонентом
  // (Ward Dispenser). Помечаем их и исключаем из целей, чтобы обход рецептов
  // оставался конечным даже для старых сохранений.
  const BROKEN_RECIPE_ITEMS = new Set();
  for (const startId of Object.keys(I)) {
    if (!I[startId]?.recipe) continue;
    const visiting = new Set(), done = new Set();
    let bad = false;
    const visit = tid => {
      if (bad) return;
      if (visiting.has(tid)) { bad = true; return; }
      if (done.has(tid)) return;
      visiting.add(tid);
      const recipe = I[tid]?.recipe;
      if (recipe) for (const opt of recipe.options || []) for (const dep of opt) {
        if (!I[dep]) { bad = true; return; }
        visit(dep);
        if (bad) return;
      }
      visiting.delete(tid); done.add(tid);
    };
    visit(startId);
    if (bad) BROKEN_RECIPE_ITEMS.add(startId);
  }
  const EVO_HAS_PARENT = new Set(Object.entries(I).filter(([tid]) => !EVO_EXCLUDED.has(tid)).flatMap(([, it]) => (it.recipe?.options || []).flat()));
  const EVO_PARENTS = {};
  for (const [tid, it] of Object.entries(I)) {
    if (EVO_EXCLUDED.has(tid)) continue;
    for (const opt of it.recipe?.options || []) for (const child of new Set(opt)) (EVO_PARENTS[child] ||= new Set()).add(tid);
  }
  // В Dota одновременно можно носить только одну пару обуви. Все апгрейды
  // Boots of Speed (включая Sabatons/Slippers от Phase и Treads of Ermacor от
  // Power Treads) — одна взаимоисключающая группа. Это правило выводим из
  // рецептов, а не из слов в названиях: Band of Elvenskin к обуви не относится.
  // Маски, орбы и Quarterstaff так не группируем — их можно копить и строить
  // из них несколько разных предметов.
  const BOOTS_ROOT = 'item_boots';
  const BOOT_BRANCH = {};
  for (const branch of EVO_PARENTS[BOOTS_ROOT] || []) {
    const stack = [branch], seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (!id || id === BOOTS_ROOT || seen.has(id)) continue;
      seen.add(id); BOOT_BRANCH[id] = branch;
      for (const parent of EVO_PARENTS[id] || []) if (parent !== BOOTS_ROOT) stack.push(parent);
    }
  }
  const BOOTS_GROUP = new Set([BOOTS_ROOT, ...Object.keys(BOOT_BRANCH)]);
  const EVO_HERO_TARGETS = {};
  const HERO_ITEM_POOLS = window.CARNIVAL_ITEM_POOLS?.heroes || {};
  // Постоянные места на доске пула: набор и порядок одинаковы для всех героев.
  // Наличие предмета отличается яркой иконкой, отсутствие — пустой ячейкой.
  const HOME_POOL_COLUMNS = 19;
  const HOME_POOL_ORDERS = {};
  for (const kind of ['items', 'antiques']) {
    HOME_POOL_ORDERS[kind] = [...new Set(Object.values(HERO_ITEM_POOLS).flatMap(p => p[kind] || []))]
      .filter(id => iconUrl(id))
      .sort((a, b) => (I[b]?.cost || 0) - (I[a]?.cost || 0) || itemNameEn(a).localeCompare(itemNameEn(b)));
  }
  const SHOP_ALL_IDS = [...new Set(Object.values(HERO_ITEM_POOLS).flatMap(p => [...(p.items || []), ...(p.antiques || [])]))].filter(id => I[id] && I[id].icon);
  const ALL_ITEM_IDS = Object.keys(I).filter(id => I[id] && I[id].icon);
  const SHOP_PAGE_SIZE = 60;
  function homeHeroPoolHtml(hero) {
    const pool = HERO_ITEM_POOLS[hero];
    if (!pool) return '';
    const hs = state.matchStats?.heroes?.[hero];
    const MIN_WR_FINALS = 20;
    const wr = id => {
      const n = hs?.final_items?.[id] || 0, w = hs?.item_wins?.[id] || 0;
      if (n < MIN_WR_FINALS) return { n, w, badge: `<span class="pool-wr none" aria-label="Недостаточно данных">—</span>`, note: n ? `Мало данных для винрейта: ${n} финальных записей · нужно от ${MIN_WR_FINALS}` : 'Надёжных данных о винрейте пока нет: предмет редко попадает в финалы или его числовой ID ещё не распознан' };
      const pct = 100 * w / n, base = hs.games ? 100 * hs.wins / hs.games : 50, delta = pct - base;
      const cls = pct >= 55 ? 'high' : pct < 45 ? 'low' : 'mid';
      return { n, w, badge: `<span class="pool-wr ${cls}" aria-label="${Math.round(pct)}% побед">${Math.round(pct)}%</span>`, note: `Винрейт ${pct.toFixed(1)}% · ${fmt(w)} побед из ${fmt(n)} финальных записей · все сложности · ${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} п.п. к среднему героя` };
    };
    const cell = (id, present, kind) => {
      if (!present) return `<span class="home-pool-cell empty ${kind}" data-tip-id="${esc(id)}" data-tip-note="Недоступно этому герою" role="img" aria-label="${esc(itemName(id))} · недоступно этому герою"><img src="${esc(iconUrl(id))}" alt="" loading="lazy"></span>`;
      const s = wr(id);
      const target = state.targetIds.includes(id);
      return `<button type="button" class="home-pool-cell present ${kind}${target ? ' target' : ''}" data-select-target="${esc(id)}" aria-pressed="${target}" data-tip-id="${esc(id)}" data-tip-note="${esc(s.note)}${target ? ` · Цель ${state.targetIds.indexOf(id) + 1} из ${state.targetIds.length}` : state.targetIds.length >= 6 ? ' · Лимит целей 6' : ''}" aria-label="${esc(itemName(id))}${target ? ` · цель номер ${state.targetIds.indexOf(id) + 1}` : ''} · ${esc(s.note)}"><img src="${esc(iconUrl(id))}" alt="" loading="lazy">${target ? `<span class="target-star" aria-hidden="true">${state.targetIds.indexOf(id) + 1}</span>` : ''}${s.badge}</button>`;
    };
    const row = (kind, label, ids, set) => `<div class="home-pool-row"><span class="home-pool-row-label ${kind}">${label}</span><div class="home-pool-grid">${HOME_POOL_ORDERS[kind].map(id => cell(id, set.has(id), kind)).join('')}</div></div>`;
    return `<section class="home-pool" aria-label="Официальный пул героя ${esc(hero)}">
      <div class="home-pool-head"><div class="home-pool-title"><i>✦</i><h3>Пул героя <b>${esc(hero)}</b></h3></div><div class="home-pool-legend"><span class="ordinary"><i></i>Предметы <b>${pool.items.length}</b></span><span class="relic"><i>✦</i>Реликвии <b>${pool.antiques.length}</b></span><span class="wr-note" title="Процент побед игроков, у которых предмет был в финальном инвентаре. Данные по всем сложностям: публичный Steam API не сообщает выбранный уровень сложности. Винрейт показывается, если предмет встретился минимум в ${MIN_WR_FINALS} финалах.">Винрейт <b>все сложности</b> · от ${MIN_WR_FINALS} финалов</span></div></div>
      <div class="home-pool-rows">${row('items', 'Предметы', pool.items, new Set(pool.items))}${row('antiques', 'Реликвии', pool.antiques, new Set(pool.antiques))}</div>
    </section>`;
  }
  function heroEvoTargets(hero) {
    if (!hero) return null;
    if (Object.prototype.hasOwnProperty.call(EVO_HERO_TARGETS, hero)) return EVO_HERO_TARGETS[hero];
    const pool = window.CARNIVAL_ITEM_POOLS?.heroes?.[hero];
    if (!pool) return null;
    const valid = new Set();
    const walk = id => {
      if (valid.has(id) || EVO_EXCLUDED.has(id)) return; valid.add(id);
      for (const opt of I[id]?.recipe?.options || []) for (const dep of opt) walk(dep);
    };
    for (const id of [...(pool.items || []), ...(pool.antiques || [])]) walk(id);
    return (EVO_HERO_TARGETS[hero] = valid);
  }
  function canEvolveForHero(id, hero) {
    const valid = heroEvoTargets(hero);
    if (!valid) return EVO_HAS_PARENT.has(id);
    return [...(EVO_PARENTS[id] || [])].some(target => valid.has(target));
  }
  const SOUV_BY_ID = Object.fromEntries(D.souvenirs.map(s => [s.id, s]));
  const SOUV_NATIVE_AFFIXES = Object.fromEntries(D.souvenirs.map(s => [s.id, D.affixes.filter(a => a.souvenir_id === s.id)]));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v = '') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const nbsp = '\u00a0';
  const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, nbsp);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const LS = {
    manual: 'carnival.manual.v1', auto: 'carnival.monitor.v1', gold: 'carnival.gold.v1',
    recipeHero: 'carnival.recipeHero.v1', souvenirHero: 'carnival.souvenirHero.v1', charmHero: 'carnival.charmHero.v1',
    wishlist: 'carnival.wishlist.v1', lastHero: 'carnival.lastHero.v1', advisor: 'carnival.advisorSouvenir.v1', target: 'carnival.targetItem.v1'
  };
  function loadJSON(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } }
  function loadTargets() {
    let raw; try { raw = JSON.parse(localStorage.getItem(LS.target) || '[]'); } catch { raw = localStorage.getItem(LS.target) || ''; }
    const arr = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : [];
    const rememberedHero = localStorage.getItem(LS.recipeHero) !== null ? localStorage.getItem(LS.recipeHero) : (localStorage.getItem(LS.lastHero) || '');
    return filterBootTargets([...new Set(arr.filter(id => typeof id === 'string' && isOfferableItem(id, rememberedHero)))]).slice(0, 6);
  }
  function saveTargets() { localStorage.setItem(LS.target, JSON.stringify(state.targetIds)); }
  function saveManual() { localStorage.setItem(LS.manual, JSON.stringify(state.manual)); }

  const state = {
    tab: 'build',
    manual: loadJSON(LS.manual, {}),
    autoCounts: {},
    autoMeta: { source: '', ts: 0, hero: null, gold: null, message: '', affixes: {}, affixCount: 0 },
    monitoring: localStorage.getItem(LS.auto) !== '0',
    treeNames: localStorage.getItem('carnival.treeNames.v1') === '1',
    lastAutoSeen: 0,
    detectedHero: null,
    shopStats: {},
    matchStats: null, matchRefreshBusy: false, matchNotice: '',
    goldManual: localStorage.getItem(LS.gold) || '',
    picks: { itemSearch: '' },
    recipe: { q: '', hero: localStorage.getItem(LS.recipeHero) !== null ? localStorage.getItem(LS.recipeHero) : (localStorage.getItem(LS.lastHero) || ''), kind: 'all', readyOnly: false, quick: '' },
    souvenir: { q: '', hero: localStorage.getItem(LS.souvenirHero) || '', kind: 'all', limit: 80 },
    charm: { q: '', hero: localStorage.getItem(LS.charmHero) || '', kind: 'all', limit: 60 },
    expandedVariants: new Set(),
    expandedNodes: new Set(),
    expandedRelic: null, expandedEvo: new Set(), expandedGoals: new Set(), inventoryEvo: null,
    wishlist: new Set((loadJSON(LS.wishlist, []) || []).filter(id => typeof id === 'string' && BY_ID[id])),
    advisorId: localStorage.getItem(LS.advisor) || '',
    targetIds: loadTargets(),
    shopDemo: { open: true, tab: 'items', q: '', detailId: null, focusId: null, focusSource: null, pickId: null, showAll: localStorage.getItem('carnival.shopAllItems.v1') === '1', hideUnavailable: localStorage.getItem('carnival.shopHideUnavailable.v1') === '1', page: 0 },
  };
  state.souvenir.hero = state.recipe.hero;
  state.charm.hero = state.recipe.hero;
  if (!state.manual || typeof state.manual !== 'object' || Array.isArray(state.manual)) state.manual = {};
  for (const id of Object.keys(state.manual)) { state.manual[id] = Math.max(0, Math.min(9, Number(state.manual[id]) || 0)); if (!state.manual[id]) delete state.manual[id]; }

  function iconUrl(id) { const it = I[id]; return it && it.icon ? `assets/items/${it.icon}.png` : ''; }
  function itemName(id) {
    if (id === 'item_dagon') return 'Dagon 1';
    const dagon = /^item_dagon_([1-5])$/.exec(id);
    if (dagon) return `Dagon ${dagon[1]}`;
    const it = I[id]; if (!it) return id.replace(/^item_/, '').replace(/_/g, ' '); return it.name_ru || it.name || id.replace(/^item_/, '').replace(/_/g, ' ');
  }
  function itemNameEn(id) { return I[id]?.name || itemName(id); }
  const HERO_SLUGS = {
    'Arc Warden':'arc_warden','Axe':'axe','Bex & Bogg':'bex','Crystal Maiden':'crystal_maiden','Dark Seer':'dark_seer',
    'Dawnbreaker':'dawnbreaker','Dazzle':'dazzle','Gyrocopter':'gyrocopter','Hoodwink':'hoodwink','Invoker':'invoker',
    'Keeper of the Light':'keeper_of_the_light','Kez':'kez','Kunkka':'kunkka','Largo':'largo','Legion Commander':'legion_commander',
    'Lina':'lina','Marci':'marci','Mars':'mars','Mirana':'mirana','Muerta':'muerta','Oracle':'oracle','Snapfire':'snapfire',
    'Sniper':'sniper','Spirit Breaker':'spirit_breaker','Techies':'techies','Timbersaw':'shredder','Troll Warlord':'troll_warlord',
    'Ursa':'ursa','Venomancer':'venomancer','Void Spirit':'void_spirit','Windranger':'windrunner'
  };
  function heroPortraitUrl(name) { const slug = HERO_SLUGS[name]; return slug ? `assets/heroes/portraits/${slug}.png` : ''; }
  function heroIconUrl(name) { const slug = HERO_SLUGS[name]; return slug ? `assets/heroes/icons/${slug}.png` : ''; }
  function sourceLabel(id) {
    const m = state.manual[id] || 0, a = state.autoCounts[id] || 0;
    return m && a ? 'both' : m ? 'manual' : a ? 'screen' : '';
  }
  function invTotals() {
    const out = {};
    for (const id of new Set([...Object.keys(state.manual), ...Object.keys(state.autoCounts)])) {
      if (!I[id] || I[id].recipe_token) continue;
      const n = Math.max(state.manual[id] || 0, state.autoCounts[id] || 0);
      if (n > 0) out[id] = n;
    }
    return out;
  }
  function isBootSlotItem(id) { return BOOTS_GROUP.has(id); }
  function isOfferableItem(id, hero = '') {
    if (!I[id] || UNAVAILABLE_ITEM_IDS.has(id) || EVO_EXCLUDED.has(id) || BROKEN_RECIPE_ITEMS.has(id)) return false;
    const valid = heroEvoTargets(hero);
    return !hero || !valid || valid.has(id);
  }
  // Не больше одной ветки обуви среди целей; ступени одной ветки (Power Treads
  // → Treads of Ermacor) образуют один путь и не конфликтуют между собой.
  function filterBootTargets(ids) {
    let branch = null;
    return ids.filter(id => {
      const b = BOOT_BRANCH[id];
      if (!b) return true;
      if (branch && b !== branch) return false;
      branch = b; return true;
    });
  }
  function primaryOwnedBootBranch(inv = invTotals()) {
    const owned = Object.keys(inv).filter(id => inv[id] > 0 && BOOT_BRANCH[id])
      .sort((a, b) => (I[b]?.cost || 0) - (I[a]?.cost || 0) || itemName(a).localeCompare(itemName(b), 'ru'));
    return owned.length ? BOOT_BRANCH[owned[0]] : null;
  }
  function ownedBootConflict(id, inv = invTotals()) {
    const branch = BOOT_BRANCH[id]; if (!branch) return null;
    const owned = Object.keys(inv).filter(x => inv[x] > 0 && BOOT_BRANCH[x] && BOOT_BRANCH[x] !== branch)
      .sort((a, b) => (I[b]?.cost || 0) - (I[a]?.cost || 0) || itemName(a).localeCompare(itemName(b), 'ru'));
    return owned[0] || null;
  }
  function ownedBootConflictHint(id, inv = invTotals()) {
    const owned = ownedBootConflict(id, inv);
    return owned ? `В инвентаре уже есть ${itemName(owned)}: другая пара обуви не собирается.` : '';
  }
  function effectiveGold() {
    const raw = String($('#goldInput')?.value ?? '').trim();
    if (raw !== '' && Number.isFinite(Number(raw))) return Math.max(0, Math.floor(Number(raw)));
    if (state.autoMeta.source === 'gsi' && Number.isFinite(Number(state.autoMeta.gold)) && state.autoMeta.gold !== null) return Math.max(0, Math.floor(Number(state.autoMeta.gold)));
    return null;
  }

  // ----- Crafting feasibility -------------------------------------------------
  function obtainPlan(id, counts, seen = new Set()) {
    if ((counts[id] || 0) > 0) { const next = { ...counts }; next[id]--; return { left: next, cost: 0 }; }
    const it = I[id];
    if (!it || !it.recipe || seen.has(id) || BROKEN_RECIPE_ITEMS.has(id)) return null;
    const nextSeen = new Set(seen); nextSeen.add(id);
    let best = null;
    for (const opt of it.recipe.options) {
      let cur = { ...counts };
      let cost = it.recipe.fee;
      let ok = true;
      for (const dep of opt) {
        const step = obtainPlan(dep, cur, nextSeen);
        if (step === null) { ok = false; break; }
        cur = step.left; cost += step.cost;
      }
      if (ok && (best === null || cost < best.cost)) best = { left: cur, cost };
    }
    return best;
  }
  function optionRequirements(opt) { const req = {}; for (const id of opt) req[id] = (req[id] || 0) + 1; return req; }
  function optionSatisfied(opt, inv) {
    const req = optionRequirements(opt);
    return Object.entries(req).every(([id, n]) => (inv[id] || 0) >= n);
  }
  function recipeStatus(a, inv = invTotals()) {
    if ((inv[a.id] || 0) > 0) return { cls: 'already', label: 'Уже есть', hint: 'Реликвия уже отмечена в вашем инвентаре.' };
    const bootConflictHint = ownedBootConflictHint(a.id, inv);
    if (bootConflictHint) return { cls: 'blocked', label: 'Другая пара обуви', hint: bootConflictHint };
    const direct = a.options.some(opt => optionSatisfied(opt, inv));
    const fee = Number(a.fee || 0);
    if (direct) {
      const gold = effectiveGold();
      if (fee > 0 && (gold === null || gold < fee)) {
        const short = gold === null ? fee : fee - gold;
        return { cls: 'near', label: `Комплект есть · не хватает ${fmt(short)} з.`, hint: gold === null ? `Все компоненты есть. Нужно оплатить рецепт: ${fmt(fee)} з. Укажи золото вверху, чтобы проверить.` : 'Все компоненты есть, но указанного золота не хватает на рецепт.', fee };
      }
      return { cls: 'now', label: 'Можно собрать', hint: fee > 0 ? 'Все компоненты есть, золота на рецепт хватает.' : '', fee };
    }
    const plan = obtainPlan(a.id, { ...inv });
    if (plan !== null) {
      const gold = effectiveGold();
      if (plan.cost > 0 && (gold === null || gold < plan.cost)) {
        const short = gold === null ? plan.cost : plan.cost - gold;
        return { cls: 'via-short', label: gold === null ? `Нужно ${fmt(short)} з.` : `Не хватает ${fmt(short)} з.`, hint: `Детали собираются из вашего инвентаря, но на рецепты по пути нужно ${fmt(plan.cost)} з.${gold === null ? ' Укажи золото вверху, чтобы проверить.' : ''}`, cost: plan.cost };
      }
      return { cls: 'via', label: 'По частям', hint: plan.cost > 0 ? `Можно собрать по частям: хотя бы один недостающий компонент сам собирается из ваших предметов. На рецепты по пути нужно ${fmt(plan.cost)} з.` : 'Промежуточные предметы собираются из вашего инвентаря.', cost: plan.cost };
    }
    if (hasOwnedIngredient(a.id, inv)) return { cls: 'path', label: 'Твой предмет в рецепте', hint: 'В этой сборке используется предмет из твоего инвентаря. Нажми на иконку, чтобы раскрыть цепочку эволюций.' };
    return { cls: 'no', label: 'Не хватает деталей' };
  }
  function canSingleFromInv(id, inv) {
    if ((inv[id] || 0) > 0) return true;
    const it = I[id];
    if (!it || !it.recipe) return false;
    return obtainPlan(id, { ...inv }) !== null;
  }
  function canCraftWithGold(id, inv, gold = effectiveGold()) {
    if ((inv[id] || 0) > 0) return true;
    const plan = obtainPlan(id, inv); if (plan === null) return false;
    return plan.cost === 0 || (gold !== null && gold >= plan.cost);
  }
  // Есть ли в дереве предмета хоть один имеющийся ингредиент на любой глубине.
  // Это подсвечивает цепочки Morbid Mask → Mask of Madness → следующая эволюция.
  function hasOwnedIngredient(id, inv, seen = new Set()) {
    const it = I[id];
    if (!it?.recipe || seen.has(id)) return false;
    seen.add(id);
    for (const opt of it.recipe.options) for (const dep of opt) {
      if ((inv[dep] || 0) > 0 || hasOwnedIngredient(dep, inv, seen)) return true;
    }
    return false;
  }

  // ----- Inventory UI ---------------------------------------------------------
  function renderInventory() {
    hideItemTip();
    const inv = invTotals();
    const ids = Object.keys(inv).sort((a, b) => {
      const sa = sourceLabel(a) === 'screen' ? 0 : sourceLabel(a) === 'both' ? 1 : 2;
      const sb = sourceLabel(b) === 'screen' ? 0 : sourceLabel(b) === 'both' ? 1 : 2;
      return sa - sb || itemName(a).localeCompare(itemName(b), 'ru');
    });
    const totalQty = Object.values(inv).reduce((s, n) => s + n, 0);
    $('#invCount').textContent = totalQty ? `${totalQty} ${plural(totalQty, ['предмет', 'предмета', 'предметов'])}` : 'пусто';
    const box = $('#invChips');
    if (!ids.length) {
      box.innerHTML = `<div class="inv-empty">Добавьте предметы или просто откройте Dota 2.</div>`;
      $('#invInsights').classList.add('hidden'); $('#invInsights').innerHTML = '';
      return;
    }
    box.innerHTML = ids.map(id => {
      const src = sourceLabel(id), name = itemName(id), n = inv[id];
      const img = iconUrl(id);
      const heroNow = state.recipe.hero || state.detectedHero || '';
      const canEvolve = canEvolveForHero(id, heroNow), selected = state.inventoryEvo === id;
      const blockedByHero = Boolean(heroNow) && EVO_HAS_PARENT.has(id) && !canEvolve;
      const canRemove = (state.manual[id] || 0) > 0;
      const autoWord = state.autoMeta.source === 'gsi' ? 'получено из игры' : 'распознано с экрана';
      const srcText = src === 'screen' ? autoWord : src === 'both' ? `есть в игре и в ручном списке` : 'добавлено вручную';
      const tip = `${name}${n > 1 ? ` · ${n} шт.` : ''} · ${srcText}`;
      const bySlot = {};
      for (const e of screenAffixes(id)) if (bySlot[e.slot] === undefined) bySlot[e.slot] = e.color;
      const pips = [0, 1, 2, 3, 4, 5].map(slot => bySlot[slot] ? `<span class="chip-affix affix-${bySlot[slot]} slot-${slot}"></span>` : '').join('');
      return `<div class="inv-chip inv-${src}${canEvolve ? ' can-evolve' : ''}${selected ? ' selected' : ''}"${canEvolve ? ` role="button" tabindex="0" data-inv-evolve="${esc(id)}"` : ''} data-tip-id="${esc(id)}" data-tip-note="${esc(`${srcText}${n > 1 ? ` · ${n} шт.` : ''}${canEvolve ? ' · нажми, чтобы показать эволюцию' : blockedByHero ? ` · нет доступных ${heroNow} эволюций по пулу героя` : ''}`)}" aria-label="${esc(tip)}${canEvolve ? ', нажми, чтобы показать эволюцию' : blockedByHero ? ', нет доступных эволюций по пулу героя' : ''}">
        ${img ? `<img src="${esc(img)}" alt="">` : ''}${pips}${n > 1 ? `<span class="chip-qty">×${n}</span>` : ''}
        ${canRemove ? `<button class="chip-remove" data-remove-id="${esc(id)}" title="Убрать одну штуку из ручного списка" aria-label="Убрать ${esc(name)}">−</button>` : ''}
      </div>`;
    }).join('');
    // На главной оставляем только сами предметы: расчётные статы и примочки
    // не должны отвлекать от того, что из этих предметов можно собрать.
    const insights = $('#invInsights');
    if (insights) { insights.classList.add('hidden'); insights.innerHTML = ''; }
  }
  function inventoryStats(inv) {
    const sums = {};
    for (const [id, n] of Object.entries(inv)) {
      for (const st of I[id]?.stats || []) {
        const m = /^([+-]?\d+(?:[.,]\d+)?)(%?)$/.exec(String(st.value || '').trim());
        if (!m) continue;
        const v = parseFloat(m[1].replace(',', '.'));
        if (!Number.isFinite(v) || v === 0) continue;
        if (!sums[st.label]) sums[st.label] = { sum: 0, pct: Boolean(m[2]) };
        sums[st.label].sum += v * n;
      }
    }
    const order = ['Сила','Ловкость','Интеллект','Все атрибуты','Урон','Броня','Здоровье','Мана','Скорость атаки','Восстановление здоровья','Восстановление маны','Скорость передвижения','Вампиризм','Уклонение','Снижение перезарядки','Усиление заклинаний','Дальность атаки','Дальность заклинаний','Сопротивление магии','Магический вампиризм'];
    return Object.entries(sums).filter(([, x]) => Math.abs(x.sum) > 1e-9).sort((a, b) => {
      const ia = order.indexOf(a[0]), ib = order.indexOf(b[0]);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a[0].localeCompare(b[0], 'ru');
    });
  }
  function renderInventoryInsights(inv) {
    const box = $('#invInsights'); if (!box) return;
    const stats = inventoryStats(inv);
    const charmCounts = {};
    for (const rows of Object.values(state.autoMeta.affixes || {})) for (const e of rows) if (AFFIX_META[e.color]) charmCounts[e.color] = (charmCounts[e.color] || 0) + 1;
    const charmOrder = ['common', 'uncommon', 'rare', 'legendary', 'ancient', 'eldritch'];
    const blocks = [];
    if (stats.length) {
      blocks.push(`<div class="insight-block"><span class="insight-head">Статы предметов</span>${stats.map(([label, x]) => {
        const val = Number.isInteger(x.sum) ? String(x.sum) : x.sum.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
        return `<span class="stat-pill">${esc(label)} <b>${x.sum > 0 ? '+' : ''}${val}${x.pct ? '%' : ''}</b></span>`;
      }).join('')}</div>`);
    }
    if (Object.keys(charmCounts).length) {
      blocks.push(`<div class="insight-block"><span class="insight-head">Мои примочки</span>${charmOrder.filter(c => charmCounts[c]).map(c => `<span class="affix-tally" title="${esc(AFFIX_META[c].label)} примочки"><span class="mini-hex affix-${c}"></span><span>${esc(AFFIX_META[c].label)}</span><b>×${charmCounts[c]}</b></span>`).join('')}</div>`);
    }
    box.innerHTML = blocks.join('');
    box.classList.toggle('hidden', blocks.length === 0);
  }
  function plural(n, forms) { const n10 = n % 10, n100 = n % 100; if (n10 === 1 && n100 !== 11) return forms[0]; if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1]; return forms[2]; }
  function inventoryChanged() { renderInventory(); renderRecipes(); renderShopDemo(); }
  function addManual(id, silent = false) {
    if (!I[id] || I[id].recipe_token) return;
    state.manual[id] = Math.min(9, (state.manual[id] || 0) + 1);
    saveManual(); inventoryChanged();
    if (!silent) toast(`${itemName(id)} — добавлено${state.manual[id] > 1 ? ` (${state.manual[id]} шт.)` : ''}`);
  }
  function removeManual(id) {
    if (!state.manual[id]) return;
    state.manual[id]--; if (!state.manual[id]) delete state.manual[id];
    saveManual(); inventoryChanged();
  }
  function clearInventory(silent = false) {
    state.manual = {}; state.autoCounts = {}; state.autoMeta = { source: '', ts: 0, hero: null, gold: null, message: '', affixes: {}, affixCount: 0 }; saveManual();
    if (window.pywebview?.api?.clear_auto) window.pywebview.api.clear_auto().catch(() => {});
    inventoryChanged(); updateDetectorStatus();
    if (!silent) toast('Инвентарь очищен');
  }
  function resetShopSelection() {
    clearInventory(true);
    state.targetIds = []; state.shopDemo.focusId = null; state.shopDemo.focusSource = null; state.expandedGoals = new Set(); state.expandedEvo = new Set();
    saveTargets();
    syncShopDemoTargets(); renderBuildPane();
    toast('Инвентарь и цели очищены');
  }
  function toast(text) {
    const el = $('#toast'); el.textContent = text; el.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 1900);
  }

  // ----- Dota-style item tooltip ----------------------------------------------
  let tipTarget = null;
  const AFFIX_META = {
    common: { label: 'обычная', color: '#00f31a' },
    uncommon: { label: 'необычная', color: '#009cff' },
    rare: { label: 'редкая', color: '#ef2ce9' },
    legendary: { label: 'легендарная', color: '#ff9500' },
    ancient: { label: 'древняя', color: '#ffff00' },
    eldritch: { label: 'жуткая', color: '#ff3428' }
  };
  function screenAffixes(id) {
    if (!['screen', 'gsi'].includes(state.autoMeta.source) || !state.autoMeta.affixes) return [];
    return Array.isArray(state.autoMeta.affixes[id]) ? state.autoMeta.affixes[id] : [];
  }
  function affixSummary(id) {
    const entries = screenAffixes(id); if (!entries.length) return '';
    const counts = {};
    for (const e of entries) if (AFFIX_META[e.color]) counts[e.color] = (counts[e.color] || 0) + 1;
    const parts = Object.entries(counts).map(([color, n]) => `${AFFIX_META[color].label}${n > 1 ? ` ×${n}` : ''}`);
    return parts.length ? `Примочки: ${parts.join(', ')}` : '';
  }
  function cleanItemDescription(it) {
    let d = (it.desc_ru || '').replace(/\s+/g, ' ').trim();
    // Localized descriptions already come from the official tooltip text:
    // keep them intact instead of applying the Russian stat-tail cleanup.
    if (it.desc_loc) return d;
    if (!d || !(it.stats || []).length) return d;
    // Чисто числовой список уже показан отдельными строками характеристик.
    if (/^[+±]\d/.test(d)) return '';
    // В конец многих описаний мастерская дописала тот же список характеристик.
    const cut = d.search(/[.!?]\s+\+\d/);
    return cut >= 0 ? d.slice(0, cut + 1).trim() : d;
  }
  function itemTooltipHtml(id, note = '', opts = {}) {
    const it = I[id]; if (!it) return '';
    const relic = BY_ID[id];
    const type = relic ? 'ANTIQUE' : it.recipe ? 'СОСТАВНОЙ ПРЕДМЕТ' : 'ПРЕДМЕТ';
    const img = iconUrl(id);
    const stats = (it.stats || []).map(s => `<div class="tt-stat"><span class="tt-val">${esc(s.value)}</span><span class="tt-label">${esc(s.label)}</span></div>`).join('');
    const affixNote = affixSummary(id);
    note = [note, affixNote].filter(Boolean).join(' · ');
    const descText = cleanItemDescription(it);
    const abilityKind = it.desc_kind || (/^Пассивн/i.test(descText) ? 'passive' : /^(Активн|Использование)/i.test(descText) ? 'active' : '');
    const ability = abilityKind === 'passive' ? 'СПОСОБНОСТЬ: Пассивная' : abilityKind === 'active' ? 'СПОСОБНОСТЬ: Активная' : 'СПОСОБНОСТЬ';
    const recipe = it.recipe;
    let recipeHtml = '';
    if (recipe?.options?.length) {
      const fee = Number(recipe.fee || 0);
      const rows = recipe.options.map(opt => {
        const parts = Object.entries(optionRequirements(opt)).map(([dep, qty]) => {
          const img = iconUrl(dep);
          return `<span class="tt-ing${BY_ID[dep] ? ' relic' : ''}"><span class="tt-ing-pic">${img ? `<img src="${esc(img)}" alt="">` : `<i>${esc(itemName(dep).slice(0, 1))}</i>`}${qty > 1 ? `<b>×${qty}</b>` : ''}</span><small>${esc(itemName(dep))}</small></span>`;
        }).join('<span class="tt-recipe-plus">+</span>');
        return `<div class="tt-recipe-row">${parts}</div>`;
      }).join('<div class="tt-recipe-or"><span></span>или<span></span></div>');
      recipeHtml = `<div class="tt-recipe">${!opts.shop && fee > 0 ? `<div class="tt-recipe-head"><small>свиток рецепта <i class="tt-coin"></i>${fmt(fee)}</small></div>` : ''}<div class="tt-recipe-rows">${rows}</div></div>`;
    }
    return `<div class="tt-head"><div class="tt-icon">${img ? `<img src="${esc(img)}" alt="">` : ''}</div><div class="tt-title-block"><div class="tt-name">${esc(itemName(id))}</div><div class="tt-subline"><span class="tt-type"><i class="tt-rune">◆</i>${esc(type)}</span>${!opts.shop ? `<span class="tt-cost"><span class="tt-coin"></span><span>${fmt(it.cost || 0)}</span></span>` : ''}</div></div></div>
      ${recipeHtml}
      ${descText ? `<div class="tt-ability">${esc(ability)}</div>` : ''}
      ${stats ? `<div class="tt-stats">${stats}</div>` : ''}
      ${descText ? `<div class="tt-desc">${esc(descText)}</div>` : ''}
      ${note ? `<div class="tt-note">${esc(note)}</div>` : ''}`;
  }
  function feeTooltipHtml(fee) {
    return `<div class="tt-head"><div class="tt-icon"><img src="assets/items/recipe.png" alt=""></div><div class="tt-title-block"><div class="tt-name">Рецепт</div><div class="tt-subline"><span class="tt-type"><i class="tt-rune">◆</i>СВИТОК РЕЦЕПТА</span><span class="tt-cost"><span class="tt-coin"></span><span>${fee > 0 ? fmt(fee) : '0'}</span></span></div></div></div>
      <div class="tt-ability">СПОСОБНОСТЬ</div><div class="tt-desc">Нужен для сборки предмета в лавке.</div>`;
  }
  function hideItemTip() { tipTarget = null; $('#dotaTooltip')?.classList.add('hidden'); }
  function positionItemTip(x, y) {
    const tip = $('#dotaTooltip'); if (!tip || tip.classList.contains('hidden')) return;
    const pad = 10, r = tip.getBoundingClientRect();
    let left = x + 18, top = y + 18;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, x - r.width - 14);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - r.height - pad);
    if (top < pad) top = pad;
    tip.style.left = left + 'px'; tip.style.top = top + 'px';
  }
  function showItemTip(el, x, y) {
    const tip = $('#dotaTooltip');
    const fee = el.dataset.tipFee;
    tip.innerHTML = fee !== undefined ? feeTooltipHtml(Number(fee)) : itemTooltipHtml(el.dataset.tipId, el.dataset.tipNote || '', el.dataset.tipShop === '1' ? { shop: true } : {});
    tip.classList.remove('hidden'); positionItemTip(x, y);
  }

  // ----- Recipes ---------------------------------------------------------------
  function recipeHaystack(a) {
    let s = [a.name, a.id, a.desc, itemName(a.id), ...(a.heroes || [])].join(' ');
    const seen = new Set();
    function add(id) { if (seen.has(id)) return; seen.add(id); s += ' ' + itemName(id) + ' ' + itemNameEn(id) + ' ' + id; const r = I[id]?.recipe; if (r) for (const opt of r.options) for (const dep of opt) add(dep); }
    for (const opt of a.options) for (const id of opt) add(id);
    return s.toLowerCase();
  }
  const HAY = Object.fromEntries(A.map(a => [a.id, recipeHaystack(a)]));
  function itemNodeHtml(id, qty, inv, depth, muted, rootStatus = null, nodeKey = null, isOpen = false) {
    const it = I[id]; const have = inv[id] || 0; const name = itemName(id); const img = iconUrl(id);
    const hasRecipe = Boolean(it?.recipe) && depth < 6;
    let cls = 'missing', mark = '', note = `не хватает: ${Math.max(0, qty - have)} шт.`;
    if (rootStatus) { cls = `root root-${rootStatus}`; note = ''; }
    else if (muted) { cls = 'muted'; note = 'необязательно'; }
    else if (have >= qty) { cls = 'owned'; mark = '✓'; note = 'есть в инвентаре'; }
    else if (qty === 1 && hasRecipe && obtainPlan(id, { ...inv }) !== null) { cls = 'craftable'; mark = '↳'; note = 'собирается из имеющихся деталей'; }
    else if (hasRecipe && hasOwnedIngredient(id, inv)) { cls = 'feeds'; mark = '◆'; note = 'можно развить из твоего предмета'; }
    const expandable = Boolean(nodeKey);
    const actionHint = expandable ? (isOpen ? 'Нажмите, чтобы свернуть ветку' : 'Нажмите, чтобы раскрыть рецепт') : '';
    const tip = `${name} · ${fmt(it?.cost || 0)} з.${note ? ' · ' + note : ''}${actionHint ? ' · ' + actionHint : ''}`;
    const tipNote = [note, actionHint].filter(Boolean).join(' · ');
    const attrs = expandable ? ` data-toggle-node="${esc(nodeKey)}" tabindex="0" role="button"` : ' role="img"';
    return `<div class="icon-node ${cls}${expandable ? ' expandable' + (isOpen ? ' open' : '') : ''}"${attrs} data-tip-id="${esc(id)}"${tipNote ? ` data-tip-note="${esc(tipNote)}"` : ''} aria-label="${esc(tip)}"><img src="${esc(img)}" alt="" loading="lazy">${qty > 1 ? `<span class="node-qty">×${qty}</span>` : ''}${mark ? `<span class="node-mark">${mark}</span>` : ''}${expandable ? `<span class="node-toggle" aria-hidden="true">${isOpen ? '−' : '+'}</span>` : ''}</div>`;
  }
  function feeNodeHtml(fee, muted = false) {
    const tip = `Рецепт · ${fmt(fee)} з.`;
    return `<div class="icon-node fee${muted ? ' muted' : ''}" role="img" aria-label="${esc(tip)}" data-tip-fee="${fee}"><img src="assets/items/recipe.png" alt="" loading="lazy"><span class="node-price">${fmt(fee)}</span></div>`;
  }
  function feeBranch(fee, muted = false) { return fee > 0 ? `<div class="ibranch">${feeNodeHtml(fee, muted)}</div>` : ''; }
  function renderBranch(rootId, id, qty, inv, path, depth, muted) {
    const it = I[id]; const have = inv[id] || 0;
    const hasRecipe = Boolean(it?.recipe) && depth < 6 && !path.has(id);
    const nodeKey = hasRecipe ? `${rootId}:${id}` : null;
    const isOpen = Boolean(nodeKey && state.expandedNodes.has(nodeKey));
    const node = itemNodeHtml(id, qty, inv, depth, muted, null, nodeKey, isOpen);
    if (!isOpen) return `<div class="ibranch">${node}</div>`;
    const next = new Set(path); next.add(id);
    return `<div class="ibranch">${node}${renderRecipeUnder(rootId, it.recipe, inv, next, depth + 1, muted || have >= qty)}</div>`;
  }
  function renderRecipeUnder(rootId, recipe, inv, path, depth, muted) {
    if (recipe.options.length === 1) {
      const kids = Object.entries(optionRequirements(recipe.options[0])).map(([id, qty]) => renderBranch(rootId, id, qty, inv, path, depth, muted)).join('') + feeBranch(recipe.fee, muted);
      return `<div class="ikids">${kids}</div>`;
    }
    const alts = recipe.options.map(opt => {
      const kids = Object.entries(optionRequirements(opt)).map(([id, qty]) => renderBranch(rootId, id, qty, inv, path, depth, muted)).join('');
      return `<div class="ibranch ialt"><div class="alt-node">или</div><div class="ikids">${kids}</div></div>`;
    }).join('');
    return `<div class="ikids ialts">${alts}${feeBranch(recipe.fee, muted)}</div>`;
  }
  function renderIconTree(a, option, inv, status, mutedRoot = false) {
    const root = itemNodeHtml(a.id, 1, inv, 0, false, status.cls);
    const kids = Object.entries(optionRequirements(option)).map(([id, qty]) => renderBranch(a.id, id, qty, inv, new Set([a.id]), 0, mutedRoot)).join('') + feeBranch(a.fee, mutedRoot);
    return `<div class="icon-tree"><div class="ibranch root-branch">${root}<div class="ikids">${kids}</div></div></div>`;
  }
  function recipeTreeHtml(a, inv, showAllVariants, status) {
    const opts = showAllVariants ? a.options : a.options.slice(0, 1);
    const mutedRoot = (inv[a.id] || 0) > 0;
    if (opts.length === 1) return renderIconTree(a, opts[0], inv, status, mutedRoot);
    return opts.map((opt, i) => `<div class="tree-variant"><div class="tree-variant-label">Вариант ${i + 1}</div>${renderIconTree(a, opt, inv, status, mutedRoot)}</div>`).join('');
  }
  function recipeCardHtml(a, status, detail = false) {
    const inv = invTotals();
    const showVariants = state.expandedVariants.has(a.id);
    const hiddenVariants = a.options.length - 1;
    return `<article class="recipe-card${detail ? ' relic-detail' : ''} status-${status.cls}" data-card-id="${esc(a.id)}">
      <div class="recipe-head">
        <div class="recipe-title-wrap">
          <div class="recipe-name-row"><h3 class="recipe-name">${esc(a.name)}</h3>${a.kind === 'component' ? '<span class="kind-tag detail">деталь</span>' : ''}</div>
          <div class="recipe-meta"><span class="recipe-cost">${fmt(a.cost)} з.</span></div>
        </div>
        ${status.cls === 'no' ? '' : `<span class="recipe-status ${status.cls}" title="${esc(status.hint || '')}">${esc(status.label)}</span>`}
      </div>
      <div class="recipe-formulas tree-box">
        <div class="tree-canvas">${recipeTreeHtml(a, inv, showVariants, status)}</div>
      </div>
      <div class="recipe-actions">
        <div class="recipe-owner-actions">
          ${hiddenVariants > 0 ? `<button class="link-btn subtle" data-toggle-variants="${esc(a.id)}">${showVariants ? 'Только первый вариант' : `Ещё ${hiddenVariants} ${plural(hiddenVariants, ['вариант', 'варианта', 'вариантов'])}`}</button>` : ''}
          ${(inv[a.id] || 0) ? '' : `<button class="tiny-btn" data-add-recipe="${esc(a.id)}" title="Отметить, что реликвия уже лежит в инвентаре">Есть</button>`}
          ${detail ? '<button class="link-btn detail-close" data-close-relic="1">Свернуть ×</button>' : ''}
        </div>
      </div>
    </article>`;
  }
  function relicTileHtml(a, status) {
    const img = iconUrl(a.id);
    return `<button type="button" class="relic-tile status-${status.cls}${state.expandedRelic === a.id ? ' selected' : ''}" data-open-relic="${esc(a.id)}" data-tip-id="${esc(a.id)}" aria-expanded="${state.expandedRelic === a.id}" aria-label="${esc(`${a.name} · ${fmt(a.cost)} з.${status.cls === 'no' ? '' : ' · ' + status.label}`)}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}
    </button>`;
  }

  // ----- Главная: интерактивный разбор именно твоего инвентаря -------------------
  function findItemChain(rootId, targetId, seen = new Set()) {
    if (rootId === targetId) return [rootId];
    if (seen.has(rootId)) return null; seen.add(rootId);
    const recipe = I[rootId]?.recipe; if (!recipe) return null;
    for (const opt of recipe.options) for (const dep of opt) {
      const rest = findItemChain(dep, targetId, seen);
      if (rest) return [rootId, ...rest];
    }
    return null;
  }
  function bestRecipeOption(recipe, inv) {
    let best = recipe.options[0], bestScore = null;
    for (const opt of recipe.options) {
      // Учитываем количество: один Bracer не закрывает Bracer×2.
      const req = optionRequirements(opt);
      let have = 0, missing = 0;
      for (const [dep, qty] of Object.entries(req)) {
        const h = Math.min(inv[dep] || 0, qty);
        have += h; missing += qty - h;
      }
      const score = [missing === 0 ? 1 : 0, have, -missing];
      if (!bestScore || score[0] > bestScore[0] || (score[0] === bestScore[0] && (score[1] > bestScore[1] || (score[1] === bestScore[1] && score[2] > bestScore[2])))) {
        best = opt; bestScore = score;
      }
    }
    return best;
  }
  function bestBuildOption(a, inv) { return bestRecipeOption(I[a.id]?.recipe || { options: a.options }, inv); }
  function goalNeeds(a, inv) {
    const left = { ...inv }, missing = {}; let gold = a.fee || 0;
    const consume = (id, qty, seen = new Set()) => {
      if (qty <= 0) return;
      const have = left[id] || 0, take = Math.min(have, qty);
      if (take) { left[id] = have - take; qty -= take; }
      if (qty <= 0) return;
      const recipe = I[id]?.recipe;
      if (!recipe || BROKEN_RECIPE_ITEMS.has(id) || seen.has(id)) { missing[id] = (missing[id] || 0) + qty; return; }
      const nextSeen = new Set(seen); nextSeen.add(id);
      gold += (recipe.fee || 0) * qty;
      const opt = bestRecipeOption(recipe, left);
      for (const dep of opt) consume(dep, qty, nextSeen);
    };
    for (const dep of bestBuildOption(a, inv)) consume(dep, 1);
    return { missing, gold };
  }
  function buildNeedsHtml(a, s, inv) {
    if (s.cls === 'blocked') return `<span class="build-needs"><span class="need-chip blocked" title="${esc(s.hint || '')}">${esc(s.label || 'Другая пара обуви')}</span></span>`;
    const needed = goalNeeds(a, inv), chips = [];
    for (const [id, short] of Object.entries(needed.missing)) {
      const img = iconUrl(id);
      chips.push(`<span class="need-chip missing" data-tip-id="${esc(id)}" title="${esc(itemName(id))}">${img ? `<img src="${esc(img)}" alt="">` : ''}${short > 1 ? `<i>×${short}</i>` : ''}</span>`);
    }
    const gold = needed.gold;
    if (gold > 0) chips.push(`<span class="need-chip fee" title="Свиток рецепта"><img src="assets/items/recipe.png" alt=""><span>${fmt(gold)}</span></span>`);
    if (!chips.length) chips.push('<span class="need-chip done" title="Все детали есть">✓</span>');
    return `<span class="build-needs">${chips.join('')}</span>`;
  }
  function buildRelicCard(a, s, opts = {}) {
    const img = iconUrl(a.id);
    const action = BY_ID[a.id] ? ` data-open-relic="${esc(a.id)}"` : '';
    return `<button type="button" class="build-relic status-${s.cls}${opts.wish ? ' wish-goal target-goal' : ''}"${action} aria-label="${esc(a.name)}">
      ${opts.wish ? '<span class="wish-star" title="Целевой предмет">★</span>' : ''}
      <span class="build-relic-icon" data-tip-id="${esc(a.id)}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}</span>
      <span class="build-relic-body"><b class="build-relic-name">${esc(a.name)}</b>${buildNeedsHtml(a, s, opts.inv || invTotals())}</span>
      ${BY_ID[a.id] ? '<span class="build-relic-go" aria-hidden="true">›</span>' : ''}
    </button>`;
  }
  function positionEvoPopovers() {
    const margin = 12;
    // Рецепт реликвии — всплывающая панель поверх карточки, а не новый ряд.
    $$('#buildDashboard .evo-goal-details').forEach(panel => {
      const card = panel.closest('.evo-card'); if (!card) return;
      const r = card.getBoundingClientRect();
      const width = Math.min(420, window.innerWidth - margin * 2);
      panel.style.width = width + 'px';
      const left = Math.max(margin, Math.min(151, window.innerWidth - margin - r.left - width));
      panel.style.left = left + 'px';
    });
    // Вложенные ступени — тоже всплывающая ветка, не меняющая размеров карточек.
    $$('#buildDashboard .evo-sub').forEach(sub => {
      const unit = sub.parentElement; if (!unit) return;
      const u = unit.getBoundingClientRect();
      const h = sub.offsetHeight;
      const below = u.bottom + 10 + h <= window.innerHeight - margin;
      sub.style.top = below ? 'calc(100% + 10px)' : 'auto';
      sub.style.bottom = below ? 'auto' : 'calc(100% + 10px)';
      sub.style.left = '50%'; sub.style.right = 'auto'; sub.style.transform = 'translateX(-50%)';
      const r = sub.getBoundingClientRect();
      const dx = r.right > window.innerWidth - margin ? window.innerWidth - margin - r.right : r.left < margin ? margin - r.left : 0;
      if (dx) sub.style.transform = `translateX(calc(-50% + ${dx}px))`;
    });
  }
  function renderBuild() {
    const box = $('#buildDashboard'); if (!box) return;
    const inv = invTotals(), invIds = Object.keys(inv);
    const hero = state.recipe.hero;
    const portrait = heroPortraitUrl(hero || '');
    const heroPill = portrait
      ? `<button type="button" id="heroPill" class="hud-hero has-hero" data-hero-picker="1" title="Нажми, чтобы сменить или убрать героя"><span class="hud-portrait"><img src="${esc(portrait)}" alt="${esc(hero)}"><span class="hero-swap-mark" aria-hidden="true">⇄</span></span><b id="heroPillName">${esc(hero)}</b></button>`
      : `<button type="button" id="heroPill" class="hud-hero is-empty" data-hero-picker="1" title="Нажми, чтобы выбрать героя"><span class="hud-portrait"><span>◆</span><span class="hero-swap-mark" aria-hidden="true">⇄</span></span><b>Выбрать героя</b></button>`;
    const heroSlot = $('#inventoryHero'); if (heroSlot) heroSlot.innerHTML = heroPill;
    if (!invIds.length && !hero && !state.targetIds.length) {
      box.innerHTML = `<div class="build-empty"><div class="build-empty-mark">◆</div><div><h3>Инвентарь пока пуст</h3><p>Открой Dota 2 или добавь предметы вручную — покажу, что уже собирается.</p></div><div class="build-empty-actions"><button type="button" class="btn btn-accent" data-build-add="1">+ Предмет</button></div></div>`;
      return;
    }
    const allowed = A.filter(a => !hero || a.heroes.includes('all') || a.heroes.includes(hero));
    const withStatus = allowed.map(a => ({ a, s: recipeStatus(a, inv) }));
    const rank = { now: 0, near: 1, via: 2, 'via-short': 2, path: 3, already: 4, no: 5 };
    withStatus.sort((x, y) => rank[x.s.cls] - rank[y.s.cls] || x.a.name.localeCompare(y.a.name));
    const group = cls => withStatus.filter(x => cls.includes(x.s.cls));
    const ready = group(['now', 'near']), via = group(['via', 'via-short']), path = group(['path']), already = group(['already']);

    // Все промежуточные предметы, которые уже можно сделать из инвентаря и которые
    // открывают путь к реликвиям текущего героя.
    const leads = {};
    for (const a of A) {
      const seen = new Set();
      const walk = id => {
        if (seen.has(id)) return; seen.add(id);
        const recipe = I[id]?.recipe; if (!recipe) return;
        for (const opt of recipe.options) for (const dep of opt) {
          (leads[dep] ||= new Set()).add(a.id); walk(dep);
        }
      };
      for (const opt of a.options) for (const dep of opt) { (leads[dep] ||= new Set()).add(a.id); walk(dep); }
    }
    const statusOf = Object.fromEntries(withStatus.map(x => [x.a.id, x.s]));
    const nextEvolutions = Object.entries(leads).filter(([id, parents]) => {
      if (BY_ID[id] || (inv[id] || 0) > 0 || !I[id]?.recipe) return false;
      return parents.size > 0 && canSingleFromInv(id, inv);
    }).map(([id, parents]) => {
      const it = I[id];
      const option = it.recipe.options.find(opt => opt.every(dep => canSingleFromInv(dep, inv))) || it.recipe.options[0];
      const deps = Object.entries(optionRequirements(option));
      const parentIds = [...parents].filter(pid => statusOf[pid]?.cls !== 'already')
        .sort((a, b) => (statusOf[a] ? rank[statusOf[a].cls] : 99) - (statusOf[b] ? rank[statusOf[b].cls] : 99) || itemName(a).localeCompare(itemName(b)));
      return { id, it, deps, parentIds };
    }).filter(x => x.parentIds.length).sort((a, b) => b.parentIds.length - a.parentIds.length || itemName(a.id).localeCompare(itemName(b.id)));

    // Дерево возможных эволюций вверх: от каждого предмета инвентаря ко всем
    // результатам его рецептов и далее. Обычные предметы (Vladmir's Offering,
    // Satanic и другие) показываются наравне с реликвиями.
    const reverse = {};
    for (const [tid, it] of Object.entries(I)) {
      if (EVO_EXCLUDED.has(tid)) continue;
      const recipe = it?.recipe; if (!recipe) continue;
      for (const opt of recipe.options) for (const child of new Set(opt)) {
        (reverse[child] ||= []).push({ target: tid, opt });
      }
    }
    const validTargets = heroEvoTargets(hero);
    const parentChoices = id => {
      const best = new Map();
      for (const e of reverse[id] || []) {
        // Показываем только цели из официального пула героя и их рецептные
        // составляющие. Если Vladimir's Offering герою недоступен — его нет.
        if (!isOfferableItem(e.target, hero)) continue;
        const req = optionRequirements(e.opt); req[id] = (req[id] || 0) - 1; if (req[id] <= 0) delete req[id];
        let score = 0;
        for (const [dep, qty] of Object.entries(req)) score += (inv[dep] || 0) >= qty ? 1000 : (inv[dep] || 0) > 0 ? 100 : canSingleFromInv(dep, inv) ? 50 : 0;
        const prev = best.get(e.target);
        if (!prev || score > prev.score) best.set(e.target, { target: e.target, req, score });
      }
      return [...best.values()].sort((a, b) => itemName(a.target).localeCompare(itemName(b.target)));
    };
    const dagonLevel = id => { const m = /^item_dagon(?:_(\d))?$/.exec(id); return m ? Number(m[1] || 1) : 0; };
    const evoName = id => { const lvl = dagonLevel(id); return lvl ? `Dagon ${lvl}` : itemName(id); };
    const evoOutcomes = (parentId, trail) => {
      const ownedBootBranch = parentId === BOOTS_ROOT ? primaryOwnedBootBranch(inv) : null;
      const next = parentChoices(parentId).filter(e => !trail.includes(e.target) && (!ownedBootBranch || BOOT_BRANCH[e.target] === ownedBootBranch));
      if (!next.length) return '';
      const bootChoices = isBootSlotItem(parentId) && next.length > 1;
      const feasibleBoots = bootChoices ? next.filter(e => !(inv[e.target] || 0) && canCraftWithGold(e.target, inv)).map(e => e.target) : [];
      const craftableBoot = feasibleBoots.length > 1 ? recommendedBootChoice(feasibleBoots, hero) : null;
      return `<div class="evo-outcomes">${next.map(e => {
        const have = (inv[e.target] || 0) > 0;
        let can = !have && canCraftWithGold(e.target, inv);
        // Из одной пары Boots of Speed можно собрать только один вариант обуви.
        // Если несколько веток формально сходятся из инвентаря, синей «собирается»
        // отмечаем только рекомендованную по матчам героя; остальные остаются
        // нейтральными возможными результатами.
        if (bootChoices && can && feasibleBoots.length > 1 && e.target !== craftableBoot) can = false;
        const cls = have ? 'owned' : can ? 'craftable' : 'feeds';
        const kind = BY_ID[e.target] ? 'relic' : 'ordinary';
        const mark = have ? '✓' : can ? '↳' : '◆';
        const deeper = parentChoices(e.target).some(p => ![...trail, e.target].includes(p.target));
        const key = [...trail, e.target].join('>');
        const expanded = deeper && state.expandedEvo.has(key);
        const level = dagonLevel(e.target);
        const tip = `${evoName(e.target)}${have ? ' · уже есть' : can ? ' · можно собрать' : ' · возможный результат'}${deeper ? ' · нажми, чтобы раскрыть дальше' : ''}`;
        const req = Object.entries(e.req).map(([dep, qty]) => {
          const ok = (inv[dep] || 0) >= qty, craft = !ok && canSingleFromInv(dep, inv);
          return `<span class="evo-req ${ok ? 'have' : craft ? 'craft' : 'missing'}" data-tip-id="${esc(dep)}" title="${esc(itemName(dep))}"><img src="${esc(iconUrl(dep))}" alt="">${qty > 1 ? `<i>×${qty}</i>` : ''}</span>`;
        }).join('');
        const tag = deeper ? 'button type="button"' : 'div';
        const body = `<span class="evo-outcome-icon" data-tip-id="${esc(e.target)}"><img src="${esc(iconUrl(e.target))}" alt="" loading="lazy">${level ? `<span class="evo-level">${level}</span>` : ''}<span class="evo-outcome-mark">${mark}</span></span><b class="evo-outcome-name">${esc(evoName(e.target))}</b>${req ? `<span class="evo-outcome-needs"><span class="evo-plus" aria-hidden="true">+</span>${req}</span>` : ''}${deeper ? `<span class="evo-more" aria-hidden="true">${expanded ? '−' : '›'}</span>` : ''}`;
        return `<div class="evo-unit"><${tag} class="evo-outcome ${cls} ${kind}${deeper ? ' can-open' : ''}${expanded ? ' expanded' : ''}"${deeper ? ` data-evo-toggle="${esc(key)}"` : ''} aria-label="${esc(tip)}" title="${esc(tip)}">${body}</${tag}>${expanded ? `<div class="evo-sub">${evoOutcomes(e.target, [...trail, e.target])}</div>` : ''}</div>`;
      }).join('')}</div>`;
    };
    const selectedEvo = state.inventoryEvo && invIds.includes(state.inventoryEvo) && canEvolveForHero(state.inventoryEvo, hero) ? state.inventoryEvo : null;
    if (state.inventoryEvo && !selectedEvo) state.inventoryEvo = null;
    const reachableRelics = id => {
      const seen = new Set([id]), stack = [id], found = [];
      while (stack.length) {
        const cur = stack.pop();
        for (const target of EVO_PARENTS[cur] || []) {
          if (!isOfferableItem(target, hero)) continue;
          if (BY_ID[target] && target !== id && !found.includes(target)) found.push(target);
          if (!seen.has(target)) { seen.add(target); stack.push(target); }
        }
      }
      return found.sort((a, b) => itemName(a).localeCompare(itemName(b)));
    };
    const goalDetailHtml = r => {
      const recipe = I[r]?.recipe, a = BY_ID[r];
      if (!recipe?.options?.length || !a) return '';
      const best = bestRecipeOption(recipe, inv);
      const optionHtml = opt => Object.entries(optionRequirements(opt)).map(([needId, qty]) => {
        const have = inv[needId] || 0;
        const cls = have >= qty ? 'have' : obtainPlan(needId, { ...inv }) !== null ? 'craft' : 'missing';
        const note = have >= qty ? 'уже есть' : cls === 'craft' ? 'можно собрать из имеющегося' : 'не хватает';
        return `<span class="evo-need ${cls}" data-tip-id="${esc(needId)}" title="${esc(itemName(needId))} · ${note}"><img src="${esc(iconUrl(needId))}" alt="" loading="lazy"><span>${esc(itemName(needId))}</span>${qty > 1 ? `<i>×${qty}</i>` : ''}</span>`;
      }).join('') + `<span class="evo-need-fee" title="Свиток рецепта">+ ${fmt(recipe.fee || 0)} з.</span>`;
      const rows = recipe.options.map(opt => `<div class="evo-need-option${opt === best ? ' best' : ''}">${optionHtml(opt)}</div>`).join('<em class="evo-need-or">или</em>');
      const left = goalNeeds(a, inv);
      const missing = Object.entries(left.missing).map(([needId, qty]) => `<span class="evo-total-need" data-tip-id="${esc(needId)}" title="${esc(itemName(needId))}"><img src="${esc(iconUrl(needId))}" alt="" loading="lazy">${qty > 1 ? `<i>×${qty}</i>` : ''}</span>`).join('');
      const total = missing || left.gold ? `${missing}${left.gold > 0 ? `<span class="evo-total-fee">${fmt(left.gold)} з.</span>` : ''}` : '<span class="evo-total-done">✓ всё есть</span>';
      return `<div class="evo-goal-detail"><div class="evo-goal-detail-title"><b>${esc(evoName(r))}</b> собирается из:</div><div class="evo-goal-options">${rows}</div><div class="evo-goal-total"><span>Не хватает:</span>${total}</div></div>`;
    };
    const evoSlots = invIds.map(id => {
      const empty = '<div class="evo-slot-empty" aria-hidden="true"></div>';
      if (selectedEvo && id !== selectedEvo) return empty;
      const direct = parentChoices(id); if (!direct.length) return empty;
      const tip = `${itemName(id)} · твой предмет`;
      // Реликвии, до которых можно дойти из этого предмета, показываем сразу
      // на той же карточке. Уже видимые прямые реликвии не дублируем.
      const directRelics = new Set(direct.filter(e => BY_ID[e.target]).map(e => e.target));
      const endpoints = reachableRelics(id).filter(r => !directRelics.has(r));
      const goalDetails = endpoints.filter(r => state.expandedGoals.has(r)).map(goalDetailHtml).filter(Boolean).join('');
      const relicStrip = endpoints.length ? `<div class="evo-relic-block"><div class="evo-relic-strip"><span class="evo-relic-caption"><i>✦</i> Реликвии</span><div class="evo-relic-list">${endpoints.map(r => { const open = state.expandedGoals.has(r) && I[r]?.recipe; return `<button type="button" class="evo-relic-end${open ? ' open' : ''}" data-evo-goal="${esc(r)}" data-tip-id="${esc(r)}" data-tip-note="Нажми, чтобы показать или скрыть рецепт"${I[r]?.recipe ? ` aria-expanded="${open}" aria-label="${esc(evoName(r))} · показать рецепт"` : ' disabled'}><img src="${esc(iconUrl(r))}" alt="" loading="lazy"><b>${esc(evoName(r))}</b>${I[r]?.recipe ? `<span class="evo-goal-toggle" aria-hidden="true">${open ? '−' : '+'}</span>` : ''}</button>`; }).join('')}</div></div>${goalDetails ? `<div class="evo-goal-details">${goalDetails}</div>` : ''}</div>` : '';
      return `<article class="evo-card" data-evo-root="${esc(id)}"><div class="evo-flow"><div class="evo-root"><span class="evo-root-icon" data-tip-id="${esc(id)}" title="${esc(tip)}"><img src="${esc(iconUrl(id))}" alt="" loading="lazy"><span class="evo-outcome-mark">✓</span></span><b>${esc(itemName(id))}</b></div><span class="evo-root-arrow" aria-hidden="true">→</span><div class="evo-right">${relicStrip}${evoOutcomes(id, [id])}</div></div></article>`;
    });
    const evoCards = evoSlots.filter(s => s.startsWith('<article'));
    const evoHtml = evoCards.length ? `<section class="build-section build-section-evo"><div class="build-section-head"><h3>${selectedEvo ? `Эволюция · ${esc(itemName(selectedEvo))}` : 'Эволюции'}</h3>${selectedEvo ? '<button type="button" class="evo-show-all" data-evo-show-all="1">← Все предметы</button>' : ''}<b>${evoCards.length}</b></div><div class="evo-grid">${evoSlots.join('')}</div></section>` : '';

    // До шести целевых предметов выбираются кликом по ярким иконкам пула героя.
    const targetRows = state.targetIds.map(id => {
      const it = I[id]; if (!it) return null;
      if (!isOfferableItem(id, hero)) return null;
      const a = BY_ID[id] || { id, name: itemName(id), cost: it.cost || 0, fee: it.recipe?.fee || 0, options: it.recipe?.options || [[id]], heroes: [], kind: 'item' };
      return { a, s: statusOf[id] || recipeStatus(a, inv) };
    }).filter(Boolean);
    const targetHtml = targetRows.length ? `<section class="build-section build-section-target"><div class="build-section-head"><h3>Целевые предметы</h3><b>${targetRows.length}</b></div><div class="build-card-grid">${targetRows.map(({ a, s }) => buildRelicCard(a, s, { inv, wish: true })).join('')}</div></section>` : '';

    const section = (cls, heading, items, renderer) => items.length ? `<section class="build-section build-section-${cls}">
      <div class="build-section-head"><h3>${esc(heading)}</h3><b>${items.length}</b></div>
      <div class="build-card-grid">${items.map(renderer).join('')}</div></section>` : '';
    let html = '';
    const inlineA = state.expandedRelic ? BY_ID[state.expandedRelic] : null;
    if (inlineA) {
      const inlineS = statusOf[inlineA.id] || recipeStatus(inlineA, inv);
      html += `<div id="buildDetail" class="build-inline-detail">${recipeCardHtml(inlineA, inlineS, true)}</div>`;
    }
    html += homeHeroPoolHtml(hero);
    html += evoHtml;
    if (targetHtml) html += targetHtml;
    if (!evoCards.length && !targetHtml) html += `<div class="build-empty build-empty-simple"><div><h3>${invIds.length ? 'Эти предметы пока не входят в рецепты' : 'Инвентарь пока пуст'}</h3><p>Нажми на яркий доступный предмет в пуле героя выше — он станет целевым, и я покажу, чего не хватает.</p></div></div>`;
    box.innerHTML = html;
    positionEvoPopovers();
  }
  function buildPaneNode(id, qty, inv, depth = 0, isRoot = false) {
    const it = I[id]; if (!it) return '';
    const have = inv[id] || 0, enough = have >= qty, recipe = it.recipe;
    let craft = false, kids = '';
    if (recipe?.options?.length && !BROKEN_RECIPE_ITEMS.has(id) && (isRoot || !enough)) {
      const opt = bestRecipeOption(recipe, inv), req = optionRequirements(opt);
      const entries = Object.entries(req);
      craft = entries.length > 0;
      if (craft && depth < 5) kids = entries.map(([dep, q]) => buildPaneNode(dep, q, inv, depth + 1)).join('');
    }
    const status = isRoot ? 'root' : enough ? 'have' : craft ? 'craft' : 'missing';
    const deficit = Math.max(0, qty - have);
    const note = enough ? `в инвентаре ${have}` : have > 0 ? `ещё ${deficit} шт.` : craft ? 'собирается' : `нужно ещё ${deficit}`;
    const num = isRoot && state.targetIds.includes(id) ? `<span class="bp-root-num">${state.targetIds.indexOf(id) + 1}</span>` : '';
    const fee = Number(recipe?.fee || 0);
    const feeBadge = fee > 0 && (isRoot || !enough) ? `<span class="bp-node-fee" title="Свиток рецепта">${fmt(fee)} з.</span>` : '';
    return `<div class="bp-branch ${status}"><div class="bp-node" data-tip-id="${esc(id)}" aria-label="${esc(itemName(id))}"><span class="bp-node-icon"><img src="${esc(iconUrl(id))}" alt="">${qty > 1 ? `<i>×${qty}</i>` : ''}</span><span class="bp-node-text"><b>${esc(itemName(id))}</b><small>${note}</small></span>${num}${feeBadge}</div>${kids ? `<div class="bp-children">${kids}</div>` : ''}</div>`;
  }
  // Обзор для предмета из инвентаря: куда его можно развить по рецептам.
  // Показываем все уникальные направления (в каталоге их не больше 20 на предмет):
  // прямые результаты — карточками, дальние — компактными чипами. Это конечный
  // обзор, а не рекурсивное дерево, поэтому он не разрастается бесконечно.
  function buildInventoryOverviewHtml(id, inv, hero = state.recipe.hero || '') {
    const isRelic = tid => Boolean(BY_ID[tid]);
    const bootFocus = isBootSlotItem(id);
    const heroTargets = heroEvoTargets(hero);
    // Официальный пул героя ограничивает все направления, не только обувь.
    // Без выбранного героя heroTargets === null, поэтому ничего не скрываем.
    const bootBranch = bootFocus ? (id === BOOTS_ROOT ? primaryOwnedBootBranch(inv) : BOOT_BRANCH[id]) : null;
    const usable = tid => {
      if (!tid || tid === id || !I[tid] || !iconUrl(tid) || !isOfferableItem(tid, hero)) return false;
      return !bootBranch || BOOT_BRANCH[tid] === bootBranch;
    };
    const parents = tid => [...(EVO_PARENTS[tid] || [])].filter(usable);
    const directSet = new Set(parents(id));
    const depths = new Map([[id, 0]]), queue = [id];
    while (queue.length) {
      const cur = queue.shift(), nextDepth = depths.get(cur) + 1;
      if (nextDepth > 8) continue;
      for (const tid of parents(cur)) {
        if (depths.has(tid)) continue;
        depths.set(tid, nextDepth); queue.push(tid);
      }
    }
    const order = (a, b) => Number(isRelic(b)) - Number(isRelic(a)) || (I[b].cost || 0) - (I[a].cost || 0) || itemName(a).localeCompare(itemName(b), 'ru');
    const direct = [...directSet].sort(order);
    const further = [...depths.keys()].filter(tid => tid !== id && !directSet.has(tid)).sort(order);
    const bootAlternatives = bootFocus && direct.length > 1;
    const recommendedId = bootAlternatives ? recommendedBootChoice(direct, hero) : null;
    if (recommendedId) direct.sort((a, b) => Number(b === recommendedId) - Number(a === recommendedId));
    const remaining = { ...inv };
    if ((remaining[id] || 0) > 0) { remaining[id]--; if (!remaining[id]) delete remaining[id]; }
    const depClass = (dep, need, counts = inv) => (counts[dep] || 0) >= need ? 'have' : canSingleFromInv(dep, counts) ? 'craft' : 'missing';
    const recipeOptionUsing = target => {
      const recipe = I[target]?.recipe; if (!recipe?.options?.length) return null;
      return bestRecipeOption(recipe, inv);
    };
    const directHtml = direct.map(tid => {
      const relic = isRelic(tid), recipe = I[tid]?.recipe, opt = recipeOptionUsing(tid), req = opt ? optionRequirements(opt) : {};
      // Один экземпляр выбранного предмета уже есть в инвентаре — показываем,
      // какие ещё детали понадобятся для этого направления.
      const rest = Object.entries(req).map(([dep, qty]) => [dep, qty - (dep === id ? 1 : 0)]).filter(([, qty]) => qty > 0);
      // Для выбранной копии количество уже занято. Если выбранный предмет
      // входит в вариант рецепта, проверяем остаток по инвентарю без него.
      const available = req[id] ? remaining : inv;
      const ownedAlready = (inv[tid] || 0) > 0;
      const plan = ownedAlready ? null : obtainPlan(tid, inv);
      const gold = effectiveGold();
      const feeNeed = ownedAlready ? 0 : (plan ? plan.cost : Number(recipe?.fee || 0));
      let statusCls, status;
      if (bootAlternatives && !ownedAlready) {
        const info = heroItemWinrate(hero, tid), recommended = tid === recommendedId;
        statusCls = `boot-choice ${recommended ? 'recommended' : 'alternative'}`;
        status = recommended
          ? (info ? `Рекомендуем · ${info.rate}% побед` : 'Рекомендуем')
          : (info ? `Альтернатива · ${info.rate}% побед` : 'Альтернатива · нет данных');
      } else if (ownedAlready) {
        statusCls = 'owned'; status = 'Уже есть';
      } else if (!plan) {
        statusCls = 'parts'; status = 'Нужны детали';
      } else if (plan.cost > 0 && (gold === null || gold < plan.cost)) {
        statusCls = 'needs-gold';
        status = `Комплект есть · не хватает ${fmt(gold === null ? plan.cost : plan.cost - gold)} з.`;
      } else {
        statusCls = 'craftable'; status = 'Можно собрать';
      }
      const bootAttrs = bootAlternatives ? ` data-boot-choice="1"${tid === recommendedId ? ' data-boot-recommended="1"' : ''}` : '';
      const needParts = rest.map(([dep, qty]) => `<span class="bp-outcome-need ${depClass(dep, qty, available)}">${esc(itemName(dep))}${qty > 1 ? ` <b>×${qty}</b>` : ''}</span>`);
      if (feeNeed > 0) needParts.push(`<span class="bp-outcome-need fee ${gold !== null && gold >= feeNeed ? 'have' : 'missing'}" title="Свиток рецепта">${fmt(feeNeed)} з.</span>`);
      const needs = needParts.join('');
      return `<button type="button" class="bp-outcome-card ${statusCls}${relic ? ' relic' : ''}" data-bp-goal="${esc(tid)}"${bootAttrs} data-tip-id="${esc(tid)}" title="Нажми, чтобы выбрать целью"><span class="bp-outcome-icon"><img src="${esc(iconUrl(tid))}" alt="" loading="lazy">${relic ? '<i class="bp-outcome-relic" aria-hidden="true">✦</i>' : ''}</span><span class="bp-outcome-info"><b class="bp-outcome-name">${esc(itemName(tid))}</b><small class="bp-outcome-status">${status}</small>${needs ? `<span class="bp-outcome-needs">${needs}</span>` : ''}</span></button>`;
    }).join('');
    const furtherHtml = further.map(tid => `<button type="button" class="bp-further-chip${isRelic(tid) ? ' relic' : ''}" data-bp-goal="${esc(tid)}" data-tip-id="${esc(tid)}" title="Нажми, чтобы выбрать целью"><img src="${esc(iconUrl(tid))}" alt="" loading="lazy">${isRelic(tid) ? '<i aria-hidden="true">✦</i>' : ''}<span>${esc(itemName(tid))}</span></button>`).join('');
    const own = I[id]?.recipe;
    let ownHtml = '';
    if (own?.options?.length) {
      const ownReq = optionRequirements(bestRecipeOption(own, inv));
      const ownParts = Object.entries(ownReq).map(([dep, qty]) => `<span class="bp-recipe-chip ${depClass(dep, qty, inv)}" data-tip-id="${esc(dep)}"><img src="${esc(iconUrl(dep))}" alt="" loading="lazy"><span>${esc(itemName(dep))}</span>${qty > 1 ? `<b>×${qty}</b>` : ''}</span>`);
      const ownFee = Number(own.fee || 0);
      if (ownFee > 0) ownParts.push(`<span class="bp-recipe-chip fee" title="Свиток рецепта"><img src="assets/items/recipe.png" alt="" loading="lazy"><span>${fmt(ownFee)} з.</span></span>`);
      // Это состав уже выбранного предмета из инвентаря, а не рецепт
      // улучшения из блока выше. «Его состав» убирает двусмысленность.
      ownHtml = `<section class="bp-own-recipe" data-own-item="${esc(id)}"><div class="bp-outcome-heading own"><span>Его состав</span><b>${Object.keys(ownReq).length}</b></div><div class="bp-own-recipe-list">${ownParts.join('')}</div></section>`;
    }
    let inner = '';
    if (bootAlternatives) {
      inner += `<section class="bp-outcome-section boots"><div class="bp-outcome-heading boots"><span>Альтернативы обуви</span><b>${direct.length}</b></div><div class="bp-boots-note">Взаимоисключающий выбор: только одна пара.</div><div class="bp-outcome-grid">${directHtml}</div></section>`;
    } else if (direct.length) {
      inner += `<section class="bp-outcome-section"><div class="bp-outcome-heading"><span>Что можно собрать</span><b>${direct.length}</b></div><div class="bp-outcome-grid">${directHtml}</div></section>`;
    }
    if (further.length) inner += `<section class="bp-outcome-section"><div class="bp-outcome-heading further"><span>Дальше по рецептам</span><b>${further.length}</b></div><div class="bp-further-list">${furtherHtml}</div></section>`;
    if (!direct.length && !further.length) {
      const heroNote = bootFocus && hero && heroTargets ? `<p>${esc(`Для ${hero} улучшений этой пары в пуле нет.`)}</p>` : '';
      inner += `<div class="bp-outcomes-empty${ownHtml ? ' with-recipe' : ''}"><b>Улучшений пока нет</b>${heroNote}</div>`;
    }
    if (ownHtml) inner += ownHtml;
    return `<div class="bp-inv-overview" aria-label="Что можно собрать">${inner}</div>`;
  }
  // Аккуратная раскладка широкого дерева: каждый родитель стоит ровно над
  // серединой своих непосредственных детей, а поддеревья не наезжают друг на друга.
  function wideTreeLayout(scroller, apply = false) {
    const gap = 18, vgap = 22;
    const measure = branch => {
      const node = branch.querySelector(':scope > .bp-node');
      const w = node.offsetWidth, h = node.offsetHeight;
      const children = [...branch.querySelectorAll(':scope > .bp-children > .bp-branch')];
      if (!children.length) return { branch, node, w, h, children: [], items: [{ branch, node, x: 0, y: 0, w, h }], left: -w / 2, right: w / 2, height: h };
      const parts = children.map(measure), xs = [0];
      for (let i = 1; i < parts.length; i++) xs[i] = xs[i - 1] + parts[i - 1].right + gap - parts[i].left;
      const parentX = (xs[0] + xs[xs.length - 1]) / 2;
      const dxs = xs.map(x => x - parentX);
      let items = [{ branch, node, x: 0, y: 0, w, h }], childHeight = 0;
      parts.forEach((part, i) => {
        childHeight = Math.max(childHeight, part.height);
        part.items.forEach(item => items.push({ ...item, x: item.x + dxs[i], y: item.y + h + vgap }));
      });
      let left = -w / 2, right = w / 2;
      items.forEach(item => { left = Math.min(left, item.x - item.w / 2); right = Math.max(right, item.x + item.w / 2); });
      return { branch, node, w, h, children: parts, items, left, right, height: h + vgap + childHeight, dxs };
    };
    const root = scroller.querySelector(':scope > .bp-branch');
    const layout = measure(root), width = layout.right - layout.left, height = layout.height;
    if (!apply) return { layout, width, height };
    let d = '';
    const draw = (part, bx, by) => {
      if (!part.children.length) return;
      const bottom = by + part.h, bus = bottom + vgap / 2;
      d += `M${bx},${bottom} V${bus} `;
      part.children.forEach((child, i) => {
        const kx = bx + part.dxs[i], ky = by + part.h + vgap;
        if (i === 0) d += `M${kx},${bus} H${bx + part.dxs[part.children.length - 1]} `;
        d += `M${kx},${bus} V${ky} `;
        draw(child, kx, ky);
      });
    };
    draw(layout, -layout.left, 0);
    scroller.classList.add('bp-tree-positioned');
    root.style.width = `${width}px`; root.style.height = `${height}px`;
    layout.items.forEach(item => { item.node.style.left = `${item.x - item.w / 2 - layout.left}px`; item.node.style.top = `${item.y}px`; });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'bp-tree-lines'); svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = `<path d="${d}" fill="none" stroke="#405663" stroke-width="1"/>`;
    root.prepend(svg);
    return { layout, width, height };
  }
  function renderBuildPane() {
    const pane = $('#buildPane'); if (!pane) return;
    const inv = invTotals(), hero = state.recipe.hero || '';
    const owned = Object.keys(inv).filter(id => inv[id] > 0 && I[id] && iconUrl(id)).sort((a, b) => (I[b].cost || 0) - (I[a].cost || 0));
    const totalInv = owned.reduce((n, id) => n + inv[id], 0);
    const targets = state.targetIds.filter(id => isOfferableItem(id, hero));
    const wanted = state.shopDemo.focusId, wantedSource = state.shopDemo.focusSource;
    let focus = wanted && I[wanted] && (targets.includes(wanted) || owned.includes(wanted) || wantedSource === 'recipe') ? wanted : targets[0] || owned[0] || null;
    let focusSource = focus ? (targets.includes(focus) ? 'target' : owned.includes(focus) ? 'inventory' : 'recipe') : null;
    state.shopDemo.focusId = focus; state.shopDemo.focusSource = focusSource;
    const isTarget = focus ? targets.includes(focus) : false;
    const slots = Math.max(9, owned.length);
    const slotHtml = Array.from({ length: slots }, (_, i) => {
      const id = owned[i];
      if (!id) return '<button type="button" class="bp-inv-slot bp-inv-empty" data-bp-add-manual="1" aria-label="Пустой слот — добавить предмет вручную"><span>+</span></button>';
      const manual = state.manual[id] || 0;
      return `<span class="bp-inv-slot bp-inv-wrap"><button type="button" class="bp-inv-item${id === focus ? ' active' : ''}" data-bp-inspect="${esc(id)}" aria-label="${esc(itemName(id))}"><img src="${esc(iconUrl(id))}" alt=""><b>${inv[id] > 1 ? `×${inv[id]}` : ''}</b></button>${manual > 0 ? `<button type="button" class="bp-inv-remove" data-bp-remove-manual="${esc(id)}" title="Убрать одну ручную копию: ${esc(itemName(id))}" aria-label="Убрать ручную копию ${esc(itemName(id))}">×</button>` : ''}</span>`;
    });
    const invHtml = `<div class="bp-inv-group bp-inv-main"><div class="bp-inv-caption">Инвентарь</div><div class="bp-inv-grid">${slotHtml.slice(0, 6).join('')}</div></div><div class="bp-inv-group bp-inv-pack"><div class="bp-inv-caption">Рюкзак</div><div class="bp-inv-grid">${slotHtml.slice(6).join('')}</div></div>`;
    const invNote = owned.length ? '' : '<div class="bp-inv-empty-note">Инвентарь пуст — запусти Dota или добавь предмет вручную.</div>';
    const targetsHtml = targets.length
      ? `<div class="bp-targets-list">${targets.map((id, i) => `<button type="button" class="bp-target${id === focus ? ' active' : ''}" data-bp-target="${esc(id)}" title="${esc(itemName(id))}" aria-label="${esc(itemName(id))} · показать дерево"><span>${i + 1}</span><img src="${esc(iconUrl(id))}" alt=""></button>`).join('')}</div>`
      : '<div class="bp-empty-line">Целей пока нет — нажми на карточку справа.</div>';
    const focusOwned = focus ? (inv[focus] || 0) > 0 : false;
    let treeHtml = '';
    if (focus) {
      const head = `<div class="bp-tree-head"><small>Дерево сборки</small><b>${esc(itemName(focus))}</b><span class="bp-root-state ${isTarget ? 'target' : focusOwned ? 'owned' : 'recipe'}">${isTarget ? `цель ${targets.indexOf(focus) + 1}` : focusOwned ? 'из инвентаря' : 'из состава'}</span></div>`;
      const focusConflict = focus && isTarget ? ownedBootConflict(focus, inv) : null;
      if (focusConflict) treeHtml = `${head}<div class="bp-tree-empty"><b>${esc(`В инвентаре уже есть ${itemName(focusConflict)}: другая пара обуви не собирается.`)}</b></div>`;
      else if (focusOwned && !isTarget) treeHtml = `${head}${buildInventoryOverviewHtml(focus, inv, hero)}`;
      else treeHtml = `${head}<div class="bp-tree-scroll">${buildPaneNode(focus, 1, inv, 0, true)}</div>`;
    } else treeHtml = '<div class="bp-tree-empty"><img src="assets/iskra/hint.png" alt=""><b>Здесь появится дерево</b><p>Выбери цель в магазине справа или предмет из своего инвентаря — покажу путь до готовой вещи.</p></div>';
    const portrait = heroPortraitUrl(hero), tile = $('#bpHeroTile'), body = $('#bpBody');
    if (tile) {
      tile.classList.toggle('empty', !hero);
      tile.title = hero ? `${hero} · нажми, чтобы сменить героя` : 'Выбрать героя';
      tile.innerHTML = `${portrait ? `<img src="${esc(portrait)}" alt="${esc(hero)}">` : '<span class="bp-hero-placeholder">?</span>'}<span class="bp-hero-switch">${hero ? '⇄ сменить' : 'выбрать'}</span><b class="bp-hero-name">${hero ? esc(hero) : 'Герой не выбран'}</b>`;
    }
    if (body) body.innerHTML = `<div class="bp-inventory"><div class="bp-title"><span>Мои предметы</span><b>${totalInv || 0}</b></div>${invNote}<div class="bp-inv-list">${invHtml}</div><button type="button" class="bp-add-manual" data-bp-add-manual="1" title="Открыть выбор предмета для ручного инвентаря">＋ Добавить предмет вручную</button></div><div class="bp-targets"><div class="bp-title"><span>Цели сборки</span><b>${targets.length} / 6</b></div>${targetsHtml}</div><div class="bp-tree${state.treeNames ? '' : ' icons-only'}">${treeHtml}</div>`;
    const scroller = body ? body.querySelector('.bp-tree-scroll') : null;
    if (scroller) {
      scroller.style.zoom = '1';
      scroller.style.transform = 'none';
      scroller.classList.remove('is-pannable'); scroller.removeAttribute('tabindex');
      const rootBranch = scroller.querySelector(':scope > .bp-branch');
      const resetWide = () => {
        scroller.classList.remove('bp-tree-horizontal', 'bp-tree-positioned');
        const svg = scroller.querySelector(':scope > .bp-branch > .bp-tree-lines'); if (svg) svg.remove();
        [...scroller.querySelectorAll('.bp-node')].forEach(n => { n.style.left = ''; n.style.top = ''; });
        if (rootBranch) { rootBranch.style.width = ''; rootBranch.style.height = ''; rootBranch.style.transform = 'none'; rootBranch.style.transformOrigin = ''; rootBranch.style.left = ''; rootBranch.style.top = ''; }
      };
      if (rootBranch) { rootBranch.style.transform = 'none'; rootBranch.style.transformOrigin = ''; rootBranch.style.left = ''; rootBranch.style.top = ''; rootBranch.style.zoom = '1'; }
      // Дерево не уменьшаем ниже 0.85: сначала пробуем широкую раскладку, затем
      // вертикальную; если и она не помещается — оставляем более крупный вариант
      // с внутренней прокруткой/панорамой, сохраняя читаемый шрифт и линии.
      const TREE_MIN_ZOOM = state.treeNames ? 0.95 : 0.85;
      let horizontal = false, sized = null, wideZoom = 0;
      if (scroller.clientWidth >= 480) {
        scroller.classList.add('bp-tree-horizontal');
        sized = wideTreeLayout(scroller, true);
        wideZoom = Math.min(1, scroller.clientWidth / Math.max(sized.width, 1), scroller.clientHeight / Math.max(sized.height, 1));
        if (wideZoom >= TREE_MIN_ZOOM) horizontal = true;
        else resetWide();
      }
      const vertZoom = Math.min(1, (scroller.clientWidth - 2) / Math.max(scroller.scrollWidth, 1), (scroller.clientHeight - 4) / Math.max(scroller.scrollHeight, 1));
      if (!horizontal && wideZoom > 0 && wideZoom < TREE_MIN_ZOOM && wideZoom >= vertZoom) {
        scroller.classList.add('bp-tree-horizontal');
        sized = wideTreeLayout(scroller, true);
        horizontal = true;
      }
      const fitZoom = horizontal ? wideZoom : vertZoom;
      const scale = Math.max(TREE_MIN_ZOOM, Math.min(1, fitZoom));
      const panned = fitZoom < TREE_MIN_ZOOM - 0.001;
      if (horizontal) {
        if (rootBranch) {
          if (panned) {
            scroller.classList.add('is-pannable'); scroller.tabIndex = 0;
            rootBranch.style.transformOrigin = 'top left';
            rootBranch.style.left = '0px'; rootBranch.style.top = '0px';
          } else {
            rootBranch.style.transformOrigin = 'top center';
            rootBranch.style.left = `${(scroller.clientWidth - sized.width) / 2}px`;
            rootBranch.style.top = '0px';
          }
          rootBranch.style.transform = `scale(${scale})`;
        }
      } else if (rootBranch) {
        rootBranch.style.zoom = String(scale);
        if (panned) { scroller.classList.add('is-pannable'); scroller.tabIndex = 0; }
      }
      if (panned) {
        requestAnimationFrame(() => {
          if (!scroller.isConnected) return;
          const max = scroller.scrollWidth - scroller.clientWidth;
          if (max > 0) scroller.scrollLeft = Math.round(max / 2);
        });
      }
    }
  }
  function fitAppToViewport() {
    const shell = document.querySelector('.app-shell'); if (!shell) return;
    shell.style.zoom = '1';
    const naturalH = shell.scrollHeight, naturalW = shell.scrollWidth;
    const availH = window.innerHeight - 2, availW = window.innerWidth - 2;
    let z = Math.min(1, availW / Math.max(naturalW, 1), availH / Math.max(naturalH, 1));
    // Как игровой HUD: умеренно ужимаем экран целиком. Слишком длинные каталоги
    // не превращаем в нечитаемую мелочь — для них масштаб не применяем.
    if (z > 0.995 || z < 0.6) { shell.style.zoom = '1'; return; }
    shell.style.zoom = String(Math.floor(z * 1000) / 1000);
  }
  let fitFrame = 0;
  function scheduleAppFit() { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(fitAppToViewport); }
  function chooseBuildGoal(id) {
    if (!I[id]) return;
    if (!isOfferableItem(id)) { toast('Этот предмет нельзя выбрать целью'); return; }
    const hero = state.recipe.hero || '';
    if (!isOfferableItem(id, hero)) { toast(`Недоступно герою ${hero}`); return; }
    const bootConflict = ownedBootConflictHint(id);
    if (bootConflict) { toast(bootConflict); return; }
    const branch = BOOT_BRANCH[id];
    let nextTargets = branch
      ? state.targetIds.filter(x => !BOOT_BRANCH[x] || BOOT_BRANCH[x] === branch)
      : [...state.targetIds];
    if (!nextTargets.includes(id)) {
      if (nextTargets.length >= 6) { toast('Можно выбрать не больше 6 целевых предметов'); return; }
      nextTargets.push(id);
    }
    state.targetIds = nextTargets; saveTargets();
    state.shopDemo.focusId = id; state.shopDemo.focusSource = 'target';
    renderBuild();
    if (state.shopDemo.open) syncShopDemoTargets();
    renderBuildPane();
  }
  function toggleTarget(id) {
    if (!I[id]) return;
    const idx = state.targetIds.indexOf(id);
    if (idx >= 0) {
      state.targetIds.splice(idx, 1);
      if (state.shopDemo.focusId === id) { state.shopDemo.focusId = state.targetIds[0] || null; state.shopDemo.focusSource = state.shopDemo.focusId ? 'target' : null; }
    }
    else {
      if (!isOfferableItem(id)) { toast('Этот предмет нельзя выбрать целью'); return; }
      const hero = state.recipe.hero || '';
      if (!isOfferableItem(id, hero)) { toast(`Недоступно герою ${hero}`); return; }
      const bootConflict = ownedBootConflictHint(id);
      if (bootConflict) { toast(bootConflict); return; }
      const branch = BOOT_BRANCH[id];
      const nextTargets = branch
        ? state.targetIds.filter(x => !BOOT_BRANCH[x] || BOOT_BRANCH[x] === branch)
        : [...state.targetIds];
      if (nextTargets.length >= 6) { toast('Можно выбрать не больше 6 целевых предметов'); return; }
      nextTargets.push(id); state.targetIds = nextTargets;
      state.shopDemo.focusId = id; state.shopDemo.focusSource = 'target';
    }
    saveTargets(); renderBuild();
    if (state.shopDemo.open) syncShopDemoTargets();
    renderBuildPane();
  }
  function renderShopTargetsBar() {
    const count = $('#shopDemoTargetCount'), box = $('#shopDemoTargets'); if (!box) return;
    count.textContent = `${state.targetIds.length} / 6`;
    box.innerHTML = Array.from({ length: 6 }, (_, i) => {
      const id = state.targetIds[i];
      return id && I[id]
        ? `<div class="sd-target-slot filled"><button type="button" class="sd-target-main" data-shop-show-target="${esc(id)}" title="${esc(itemName(id))} · показать в дереве слева"><span class="sd-target-slot-num">${i + 1}</span><img src="${esc(iconUrl(id))}" alt=""></button><button type="button" class="sd-target-remove" data-shop-untarget="${esc(id)}" title="Убрать из целей" aria-label="Убрать ${esc(itemName(id))} из целей"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V2.8h4v1.7M4.3 4.5l.6 8.2h6.2l.6-8.2M6.5 6.8v4M9.5 6.8v4"/></svg></button></div>`
        : `<span class="sd-target-slot empty"><i>${i + 1}</i><em>пусто</em></span>`;
    }).join('');
  }
  // Меняет только отметки целей, не пересоздавая витрину: без мигания и повторной анимации.
  function syncShopDemoTargets() {
    const grid = $('#shopDemoGrid'); if (!grid) return;
    grid.querySelectorAll('[data-shop-item]').forEach(card => {
      const idx = state.targetIds.indexOf(card.dataset.shopItem);
      const targeted = idx >= 0;
      const art = card.querySelector('.sd-card-art'); if (!art) return;
      let num = art.querySelector('.sd-target-num');
      if (card.classList.contains('targeted') !== targeted) {
        card.classList.toggle('targeted', targeted);
        if (targeted) {
          if (!num) { num = document.createElement('span'); num.className = 'sd-target-num'; art.appendChild(num); }
          num.textContent = String(idx + 1);
        } else if (num) num.remove();
        const hint = card.querySelector('.sd-add-hint,.sd-in-target');
        if (hint) { hint.className = targeted ? 'sd-in-target' : 'sd-add-hint'; hint.textContent = targeted ? 'цель' : '+ цель'; }
      } else if (targeted && num && num.textContent !== String(idx + 1)) {
        // Номера уже выбранных целей пересчитываются после удаления средней.
        num.textContent = String(idx + 1);
      }
    });
    renderShopTargetsBar();
  }
  // ----- Демо магазина в духе Dota: отдельная выдвижная панель, старый вид не меняется -----
  function hideWinrateInfo() { const pop = $('#winratePopover'); if (pop) pop.classList.add('hidden'); }
  function showWinrateInfo(id, anchor) {
    let pop = $('#winratePopover');
    if (!pop) { pop = document.createElement('div'); pop.id = 'winratePopover'; pop.className = 'wr-popover hidden'; pop.setAttribute('role', 'dialog'); document.body.appendChild(pop); }
    if (pop.dataset.forId === id && !pop.classList.contains('hidden')) { hideWinrateInfo(); return; }
    const hero = state.recipe.hero || '', hs = state.matchStats?.heroes?.[hero], n = hs?.final_items?.[id] || 0, w = hs?.item_wins?.[id] || 0;
    if (n < 20) { hideWinrateInfo(); return; }
    const pct = 100 * w / n, base = hs.games ? 100 * hs.wins / hs.games : null, delta = base != null ? pct - base : null;
    pop.dataset.forId = id;
    pop.innerHTML = `<div class="wr-pop-head"><div><small>Расшифровка винрейта</small><b>${esc(itemName(id))}</b></div><button type="button" class="wr-pop-close" data-close-wr aria-label="Закрыть">×</button></div><div class="wr-pop-big"><strong>${Math.round(pct)}%</strong><span>побед<br>из финалов с предметом</span></div><div class="wr-pop-math"><div><span>Побед</span><b>${fmt(w)}</b></div><div><span>Финальных записей</span><b>${fmt(n)}</b></div><div><span>Точный процент</span><b>${pct.toFixed(1)}%</b></div></div><p>Берутся матчи, где этот предмет оказался в финальной сборке героя ${esc(hero)}. Порог надёжности — не меньше 20 таких финалов. Учитываются все сложности.</p>${base != null ? `<div class="wr-pop-base">Средний винрейт героя: <b>${base.toFixed(1)}%</b><i>·</i><b>${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} п.п.</b> к его среднему</div>` : ''}`;
    pop.classList.remove('hidden');
    const a = anchor.getBoundingClientRect(), pr = pop.getBoundingClientRect();
    let left = a.left - 20, top = a.top - pr.height - 10;
    left = Math.max(12, Math.min(window.innerWidth - pr.width - 12, left));
    if (top < 10) top = Math.min(window.innerHeight - pr.height - 10, a.bottom + 10);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function renderShopDemoDetail(id) {
    const box = $('#shopDemoDetail'); if (!box) return;
    if (!id || !I[id]) { box.innerHTML = '<div class="sd-detail-empty">Наведи курсор на предмет: здесь появится его состав, а описание и способности — во всплывающей подсказке.</div>'; return; }
    state.shopDemo.detailId = id;
    const hero = state.recipe.hero || '';
    const rate = advisorRate(hero, id);
    const owned = invTotals()[id] || 0;
    const hp = hero ? HERO_ITEM_POOLS[hero] : null;
    const available = Boolean(hp && [...hp.items, ...hp.antiques].includes(id));
    const legacyNote = !isOfferableItem(id) ? 'Этот предмет не предлагается к сборке' : '';
    const note = [legacyNote, ownedBootConflictHint(id), hero && !available ? `Недоступно герою ${hero}` : '', owned ? `В твоём инвентаре: ${owned} шт.` : 'В инвентаре пока нет', rate != null ? `винрейт ${rate}% по всем сложностям` : ''].filter(Boolean).join(' · ');
    const it = I[id], recipe = it.recipe, type = BY_ID[id] ? 'РЕЛИКВИЯ' : recipe ? 'СОСТАВНОЙ ПРЕДМЕТ' : 'ПРЕДМЕТ';
    let recipeHtml = '';
    if (recipe?.options?.length) {
      const inv = invTotals(), opt = bestRecipeOption(recipe, inv), req = optionRequirements(opt);
      const items = Object.entries(req).map(([dep, qty]) => {
        const have = (inv[dep] || 0) >= qty, craft = !have && obtainPlan(dep, { ...inv }) !== null;
        return `<button type="button" class="sd-ing ${have ? 'have' : craft ? 'craft' : 'missing'}" data-recipe-item="${esc(dep)}" data-tip-id="${esc(dep)}" data-tip-shop="1" data-tip-note="${have ? 'Уже есть в инвентаре' : craft ? 'Можно собрать' : 'Не хватает для сборки'}" aria-label="${esc(itemName(dep))} · открыть дерево"><img src="${esc(iconUrl(dep))}" alt="">${qty > 1 ? `<b>×${qty}</b>` : ''}</button>`;
      }).join('<i class="sd-ing-plus">+</i>');
      recipeHtml = `<div class="sd-d-recipe"><div class="sd-d-ingredients">${items}${recipe.options.length > 1 ? `<span class="sd-d-more">или ещё ${recipe.options.length - 1} ${plural(recipe.options.length - 1, ['вариант', 'варианта', 'вариантов'])}</span>` : ''}</div></div>`;
    }
    box.innerHTML = `<div class="sd-detail-card"><div class="sd-d-head"><span class="sd-d-icon"><img src="${esc(iconUrl(id))}" alt=""></span><div><h3>${esc(itemName(id))}</h3><div class="sd-d-meta"><span class="sd-d-type">${type}</span>${rate != null ? `<button type="button" class="sd-d-rate" data-wr-info="${esc(id)}" title="Нажми, чтобы узнать, как посчитан процент побед">${rate}% побед</button>` : ''}</div></div></div><div class="sd-d-info">${recipeHtml}</div></div>`;
  }
  function renderShopDemo() {
    const layer = $('#shopDemo'); if (!layer) return;
    layer.classList.toggle('hidden', !state.shopDemo.open);
    layer.setAttribute('aria-hidden', state.shopDemo.open ? 'false' : 'true');
    if (!state.shopDemo.open) return;
    requestAnimationFrame(() => layer.classList.add('open'));
    const hero = state.recipe.hero || '', pool = hero ? HERO_ITEM_POOLS[hero] : null;
    const gold = effectiveGold();
    $('#shopDemoGold').textContent = gold !== null ? fmt(gold) : '—';
    const showAll = Boolean(state.shopDemo.showAll);
    // В классическом каталоге все предметы доступны, поэтому фильтр серых там
    // неактивен и не меняет страницы. Выбор пользователя при этом сохраняется.
    const poolIds = pool ? [...pool.items, ...pool.antiques] : [];
    const availableIds = new Set(showAll ? ALL_ITEM_IDS : poolIds);
    const offerableForCard = id => availableIds.has(id) && isOfferableItem(id, hero);
    const allIds = showAll ? ALL_ITEM_IDS : pool ? SHOP_ALL_IDS : [];
    const hideGrey = Boolean(state.shopDemo.hideUnavailable && pool && !showAll);
    const hideDisabled = showAll || !pool;
    const hideTitle = showAll
      ? 'В классическом магазине все предметы доступны'
      : !pool ? 'Сначала выбери героя' : 'Скрыть серые предметы, недоступные герою';
    let countText = '';
    if (showAll) countText = `Все предметы <b>${ALL_ITEM_IDS.length}</b><i>·</i>классический магазин Dota`;
    else if (hero && pool) {
      const greyCount = allIds.length - availableIds.size;
      countText = `Доступно герою <b>${availableIds.size}</b><i>·</i>серых <b>${greyCount}</b>${hideGrey ? `<i>·</i>скрыто <b>${greyCount}</b>` : ''}`;
    }
    else countText = 'Герой не выбран — нажми на большой портрет слева или запусти Dota 2.';
    $('#shopDemoHero').innerHTML = `<div class="sd-shop-summary${!showAll && !(hero && pool) ? ' empty' : ''}"><span class="sd-shop-count">${countText}</span><span class="sd-shop-filters"><label class="sd-all-items" title="Показать классический магазин Dota со всеми предметами"><input type="checkbox" id="shopAllItemsToggle"${showAll ? ' checked' : ''}><span class="sd-all-check">✓</span><span>Показать все предметы</span></label><label class="sd-all-items sd-hide-unavailable${hideDisabled ? ' is-disabled' : ''}" title="${esc(hideTitle)}"><input type="checkbox" id="shopHideUnavailableToggle"${hideGrey ? ' checked' : ''}${hideDisabled ? ' disabled' : ''}><span class="sd-all-check">✓</span><span>Скрыть недоступные</span></label></span><span class="sd-shop-pager" id="shopPager"></span></div>`;
    // По умолчанию — только финальные предметы режима. Галочка открывает весь классический каталог.
    const q = state.shopDemo.q.trim().toLowerCase();
    const filteredIds = allIds.filter(id => (!hideGrey || availableIds.has(id)) && (!q || `${itemName(id)} ${itemNameEn(id)}`.toLowerCase().includes(q))).sort((a, b) => (I[b].cost || 0) - (I[a].cost || 0) || itemName(a).localeCompare(itemName(b)));
    const totalPages = showAll ? Math.max(1, Math.ceil(filteredIds.length / SHOP_PAGE_SIZE)) : 1;
    if (state.shopDemo.page >= totalPages) state.shopDemo.page = totalPages - 1;
    if (state.shopDemo.page < 0) state.shopDemo.page = 0;
    const ids = showAll ? filteredIds.slice(state.shopDemo.page * SHOP_PAGE_SIZE, (state.shopDemo.page + 1) * SHOP_PAGE_SIZE) : filteredIds;
    const pager = $('#shopPager');
    if (pager) pager.innerHTML = showAll && totalPages > 1 ? `<button type="button" id="shopPrevPage" title="Предыдущая страница"${state.shopDemo.page <= 0 ? ' disabled' : ''}>‹</button><b>${state.shopDemo.page + 1} / ${totalPages}</b><button type="button" id="shopNextPage" title="Следующая страница"${state.shopDemo.page >= totalPages - 1 ? ' disabled' : ''}>›</button>` : '';
    const inv = invTotals();
    const grid = $('#shopDemoGrid');
    grid.style.setProperty('--sd-cols', '6'); grid.style.setProperty('--sd-art-h', '52px');
    if (!showAll && !pool) grid.innerHTML = `<div class="sd-empty"><img class="sd-empty-iskra" src="assets/iskra/welcome.png" alt=""><b>Выбери героя</b><p>Магазин показывает официальный пул героя. Или включи «Показать все предметы».</p></div>`;
    else if (!ids.length) grid.innerHTML = `<div class="sd-empty"><img class="sd-empty-iskra" src="assets/iskra/error.png" alt=""><b>Ничего не найдено</b><p>В этом разделе пула нет подходящего предмета.</p></div>`;
    const makeCard = (id, n) => {
      const it = I[id], owned = inv[id] || 0, relic = Boolean(BY_ID[id]);
      const offerable = isOfferableItem(id, hero), available = offerableForCard(id);
      const legacyBlocked = !isOfferableItem(id);
      const bootBlocked = Boolean(ownedBootConflict(id, inv));
      const targetIdx = available && !bootBlocked ? state.targetIds.indexOf(id) : -1, rate = available ? advisorRate(hero, id) : null;
      const cardNote = !available ? (legacyBlocked ? 'Этот предмет не предлагается к сборке' : 'Недоступно этому герою') : bootBlocked ? ownedBootConflictHint(id, inv) : '';
      const ariaNote = available ? '' : legacyBlocked ? ' · недоступно к сборке' : ' · недоступно герою';
      return `<button type="button" class="sd-card${owned ? ' owned' : ''}${targetIdx >= 0 ? ' targeted' : ''}${state.shopDemo.pickId === id ? ' selected' : ''}${relic ? ' relic' : ''}${available ? '' : ' unavailable'}${bootBlocked ? ' boot-blocked' : ''}" style="--i:${n}" data-shop-item="${esc(id)}" data-shop-available="${available ? '1' : '0'}" data-legacy-blocked="${legacyBlocked ? '1' : '0'}" data-boot-blocked="${bootBlocked ? '1' : '0'}"${available && !bootBlocked ? ' draggable="true"' : ''} data-tip-id="${esc(id)}" data-tip-shop="1" data-tip-note="${esc(cardNote)}" aria-disabled="${available ? 'false' : 'true'}" aria-label="${esc(itemName(id))}${ariaNote}">
        <span class="sd-card-art"><img src="${esc(iconUrl(id))}" alt="" loading="lazy" draggable="false">${targetIdx >= 0 ? `<span class="sd-target-num">${targetIdx + 1}</span>` : ''}${owned ? `<span class="sd-owned-badge" title="Есть в инвентаре">✓${owned > 1 ? ` ×${owned}` : ''}</span>` : ''}${rate != null ? `<span class="sd-rate${rate >= 55 ? ' high' : rate < 45 ? ' low' : ''}">${rate}%</span>` : ''}</span>
      </button>`;
    };
    const ordinaryIds = ids.filter(id => !BY_ID[id]).sort((a, b) => Number(offerableForCard(b)) - Number(offerableForCard(a)) || (I[b].cost || 0) - (I[a].cost || 0));
    const relicIds = ids.filter(id => BY_ID[id]).sort((a, b) => Number(offerableForCard(b)) - Number(offerableForCard(a)) || (I[b].cost || 0) - (I[a].cost || 0));
    let cardNumber = 0;
    const groupHtml = (label, kind, list) => !list.length ? '' : `<div class="sd-group-title ${kind}"><span>${label}</span><i></i><b>${list.length}</b></div>` + list.map(id => makeCard(id, cardNumber++)).join('');
    const headings = (ordinaryIds.length ? 1 : 0) + (relicIds.length ? 1 : 0);
    if (ids.length) grid.innerHTML = groupHtml('Предметы', 'items', ordinaryIds) + groupHtml('Реликвии', 'relics', relicIds);
    // Подгоняем размеры витрины под реальную высоту окна: все карточки помещаются
    // без прокрутки. Как в игровом магазине, при изменении окна сетка пересчитывается.
    if (ids.length) {
      const gap = 6, availH = grid.clientHeight - 20, availW = grid.clientWidth - 28, overhead = 11;
      // Не дробим витрину на десятки крошечных марок и не раздуваем иконки:
      // держим 46–52 px по высоте, а проценты больше не лежат поверх картинки.
      // Если такие иконки не помещаются по высоте, разрешаем аккуратную
      // прокрутку только внутри витрины (иконки до 48 px).
      const MAX_ART = 52, SCROLL_ART = 48, MIN_FIT_ART = 46;
      const rowsFor = cols => (ordinaryIds.length ? Math.ceil(ordinaryIds.length / cols) : 0) + (relicIds.length ? Math.ceil(relicIds.length / cols) : 0);
      const scoreFor = (cw, art) => {
        const ratio = (cw - 8) / Math.max(art, 1);
        return art * (1 - Math.min(.45, Math.abs(Math.log(ratio / 1.375))) * .35);
      };
      let bestFit = null, bestScroll = null;
      for (let cols = 3; cols <= 22; cols++) {
        const rows = rowsFor(cols), cw = (availW - gap * (cols - 1)) / cols;
        const ideal = Math.max(8, Math.min(MAX_ART, (cw - 8) / 1.375));
        // Вариант «всё видно без прокрутки».
        if (cols >= 6) {
          const totalRows = rows + headings;
          const maxArt = (availH - gap * (totalRows - 1) - headings * 14) / rows - overhead;
          if (maxArt >= 8) {
            const art = Math.min(MAX_ART, maxArt, ideal);
            if (art >= MIN_FIT_ART) {
              const score = scoreFor(cw, art);
              if (!bestFit || score > bestFit.score) bestFit = { cols, art, score, scroll: false };
            }
          }
        }
        // Вариант с прокруткой: крупные иконки важнее, чем втиснуть всё любой ценой.
        if (cols <= 16) {
          const art = Math.max(8, Math.min(SCROLL_ART, (cw - 8) / 1.375));
          const score = scoreFor(cw, art);
          if (!bestScroll || score > bestScroll.score) bestScroll = { cols, art, score, scroll: true };
        }
      }
      const best = bestFit || bestScroll || { cols: 13, art: 32, scroll: true };
      grid.classList.toggle('sd-scroll', Boolean(best.scroll));
      grid.style.setProperty('--sd-cols', String(best.cols));
      grid.style.setProperty('--sd-art-h', `${Math.floor(best.art)}px`);
    } else grid.classList.remove('sd-scroll');
    const detailId = state.shopDemo.detailId && ids.includes(state.shopDemo.detailId) ? state.shopDemo.detailId : ids[0];
    renderShopDemoDetail(detailId);
    renderShopTargetsBar();
    renderBuildPane();
  }
  function openShopDemo() {
    state.shopDemo.open = true; state.shopDemo.detailId = null;
    const layer = $('#shopDemo'); layer.classList.remove('hidden'); renderShopDemo();
    // После первого layout пересчитываем сетку по фактической высоте панели.
    setTimeout(() => { if (state.shopDemo.open) renderShopDemo(); }, 45);
    setTimeout(() => $('#shopDemoSearch')?.focus(), 260);
  }
  function closeShopDemo() {
    // Магазин — постоянный главный экран; закрытие отключено.
  }
  function activateTab(name) {
    state.tab = name;
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
    if (name === 'recipes') fitTrees();
    if (name === 'pool') renderPoolTab();
    scheduleAppFit();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function openRelicDetail(id, focusId = null) {
    state.expandedRelic = id;
    if (focusId) {
      const chain = findItemChain(id, focusId);
      if (chain) for (const nodeId of chain.slice(1)) state.expandedNodes.add(`${id}:${nodeId}`);
    }
    renderRecipes();
    const detail = state.tab === 'build' ? $('#buildDetail .relic-detail') : $('#relicDetail .relic-detail');
    if (detail) detail.scrollIntoView({ block: 'nearest' });
  }
  function fitTrees() {
    $$('.recipe-card').forEach(card => {
      card.classList.remove('wide-tree');
      const canvas = card.querySelector('.tree-canvas');
      if (canvas && canvas.clientWidth > 0 && canvas.scrollWidth > canvas.clientWidth + 2) card.classList.add('wide-tree');
    });
  }
  function renderRecipes() {
    hideItemTip();
    const f = state.recipe; const inv = invTotals(); const q = f.q.trim().toLowerCase();
    const withStatus = A.map(a => ({ a, s: recipeStatus(a, inv) }));
    const forCounts = withStatus.filter(({ a }) => {
      if (f.hero && !(a.heroes.includes('all') || a.heroes.includes(f.hero))) return false;
      if (f.kind !== 'all' && a.kind !== f.kind) return false;
      return true;
    });
    const nowCount = forCounts.filter(x => ['now', 'near'].includes(x.s.cls)).length;
    const viaCount = forCounts.filter(x => ['via', 'via-short'].includes(x.s.cls)).length;
    const pathCount = forCounts.filter(x => x.s.cls === 'path').length;
    $('#statNow').textContent = nowCount; $('#statVia').textContent = viaCount; $('#statPath').textContent = pathCount;
    $('#quickNowBtn').setAttribute('aria-pressed', String(f.quick === 'now'));
    $('#quickViaBtn').setAttribute('aria-pressed', String(f.quick === 'via'));
    $('#quickPathBtn').setAttribute('aria-pressed', String(f.quick === 'path'));
    const craftBadge = $('#invCraftBadge');
    craftBadge.textContent = nowCount > 0 ? `Собирается: ${nowCount}` : `В рецептах: ${pathCount}`;
    craftBadge.classList.toggle('path', nowCount === 0 && pathCount > 0);
    craftBadge.classList.toggle('hidden', nowCount === 0 && pathCount === 0);
    let rows = withStatus.filter(({ a, s }) => {
      if (q && !HAY[a.id].includes(q)) return false;
      if (f.hero && !(a.heroes.includes('all') || a.heroes.includes(f.hero))) return false;
      if (f.kind !== 'all' && a.kind !== f.kind) return false;
      if (f.readyOnly && s.cls === 'no') return false;
      if (f.quick === 'now' && !['now', 'near'].includes(s.cls)) return false;
      if (f.quick === 'via' && !['via', 'via-short'].includes(s.cls)) return false;
      if (f.quick === 'path' && s.cls !== 'path') return false;
      return true;
    });
    const rank = { now: 0, near: 1, via: 2, 'via-short': 2, path: 3, already: 4, no: 5 };
    rows.sort((x, y) => rank[x.s.cls] - rank[y.s.cls] || x.a.name.localeCompare(y.a.name));
    const list = $('#recipesList');
    const groupOf = cls => ['now', 'near'].includes(cls) ? 'now' : ['via', 'via-short'].includes(cls) ? 'via' : cls === 'path' ? 'path' : cls === 'already' ? 'already' : 'rest';
    const groupLabel = { now: 'Собирается сейчас', via: 'Можно собрать по частям', path: 'Есть путь из твоего инвентаря', already: 'Уже есть в инвентаре', rest: 'Остальной каталог' };
    const groupCounts = {}; for (const row of rows) { const g = groupOf(row.s.cls); groupCounts[g] = (groupCounts[g] || 0) + 1; }
    const showGroups = Object.keys(inv).length > 0 && !q && rows.some(r => groupOf(r.s.cls) !== 'rest');
    const openRow = state.expandedRelic && BY_ID[state.expandedRelic] ? { a: BY_ID[state.expandedRelic], s: recipeStatus(BY_ID[state.expandedRelic], inv) } : null;
    const detailBox = $('#relicDetail');
    if (detailBox) { detailBox.innerHTML = openRow ? recipeCardHtml(openRow.a, openRow.s, true) : ''; detailBox.classList.toggle('hidden', !openRow); }
    let lastGroup = null, cardsHtml = '';
    for (const { a, s } of rows) {
      const g = groupOf(s.cls);
      if (showGroups && g !== lastGroup && !(g === 'rest' && !['now', 'via', 'path', 'already'].some(k => groupCounts[k]))) {
        cardsHtml += `<div class="recipe-group-head group-${g}"><span>${esc(groupLabel[g])}</span><b>${groupCounts[g]}</b></div>`;
      }
      lastGroup = g;
      cardsHtml += relicTileHtml(a, s);
    }
    list.innerHTML = cardsHtml;
    fitTrees();
    $('#recipesEmpty').classList.toggle('hidden', rows.length > 0);
    $('#recipeResultCount').textContent = `${rows.length} ${plural(rows.length, ['реликвия', 'реликвии', 'реликвий'])}${rows.length !== A.length ? ` из ${A.length}` : ''}`;
    const hints = []; if (q) hints.push(`поиск: «${f.q.trim()}»`); if (f.hero) hints.push(`герой: ${f.hero}`); if (f.kind === 'main') hints.push('только основные'); if (f.kind === 'component') hints.push('только детали'); if (f.readyOnly) hints.push('только из инвентаря'); if (f.quick === 'now') hints.push('собирается сейчас'); if (f.quick === 'via') hints.push('по частям'); if (f.quick === 'path') hints.push('есть путь из инвентаря');
    $('#recipeFilterHint').textContent = hints.join(' · ');
    renderBuild();
  }

  // ----- Souvenirs -------------------------------------------------------------
  function availableForSouvenir(s, hero) {
    if (!hero) return true;
    if (s.availability_kind === 'general') {
      const m = /кроме\s+(.+)$/.exec(s.availability || ''); return !m || m[1].trim() !== hero;
    }
    return (s.heroes || []).includes(hero);
  }
  function souvAvailShort(s) {
    if (s.availability_kind === 'exclusive') return { text: `Только для: ${s.heroes.join(', ')}`, cls: 'exclusive', title: `Доступен только ${s.heroes.join(', ')}` };
    if (s.availability_kind === 'general') return { text: s.availability || 'Все герои', cls: '', title: s.availability || 'Все герои' };
    const n = s.heroes.length; return { text: `Доступен ${n} ${plural(n, ['герою', 'героям', 'героям'])}: ${s.heroes.slice(0, 4).join(', ')}${n > 4 ? '…' : ''}`, cls: '', title: `Доступен: ${s.heroes.join(', ')}` };
  }
  const SOUV_HAY = Object.fromEntries(D.souvenirs.map(s => [s.id, [s.name, s.desc, s.availability, ...(s.heroes || [])].join(' ').toLowerCase()]));
  // ----- Советник под выбранный сувенир ----------------------------------------
  const ADVISOR_TRACKS = {
    attack: { label: 'Атака', re: /атак|вампиризм|крит|проруб|физическ|скорострельн|залп|стрел|глеф|кровотеч|метк/giu },
    spell: { label: 'Заклинания', re: /(?:магическ|заклинани|способност|взрыв|радиус|перезаряд|мана|маны|чар|проклят|электрик|урон в секунду|чистым уроном)[а-яё]*|(?<![а-яё])(?:огн|молн|лед|яд)[а-яё]*/giu },
    defense: { label: 'Живучесть', re: /здоров|брон|лечен|щит|сопротивлен|регенерац|неуязвим|барьер|вампиризм|уклонен/giu },
    summon: { label: 'Призывы и союзники', re: /голем|зомби|турел|призыв|союзник|стрелк|копи|иллюзи|дух|вард|тотем/giu },
    active: { label: 'Активные предметы', re: /использование:|нажмите|примен|активн|переключаем/giu },
  };
  const ADVISOR_SPECIAL_HINT = {
    'Усилитель примочек': 'Золотая находка для предмета, в котором уже есть другие примочки: усиливает их все сразу.',
    'Активное заклинание': 'Для предмета с полезным активным заклинанием: усиливает то, что вы нажимаете.',
    'Базовые бонусы предмета': 'Для предмета, чьи статы и пассивные свойства важны сами по себе.',
    'Доп. заряд предмета': 'Ситуативно: пригодится активному предмету, которому нужен второй заряд.',
  };
  function advisorHero() { return state.detectedHero || state.recipe.hero || state.souvenir.hero || ''; }
  function souvenirTriple(s, hero) {
    const native = SOUV_NATIVE_AFFIXES[s.id] || [];
    const text = [s.desc || '', ...native.flatMap(a => (a.lines || []).map(l => l.title)), ...native.map(a => a.own_desc || '')].join(' ').toLowerCase();
    const scores = {};
    for (const [k, t] of Object.entries(ADVISOR_TRACKS)) scores[k] = (text.match(t.re) || []).length;
    if (hero) {
      const abilities = new Set(D.affixes.filter(a => a.kind === 'ability' && a.hero === hero).map(a => a.ability_name).filter(Boolean));
      const mentions = [...abilities].filter(n => text.includes(n.toLowerCase())).length;
      scores.spell += mentions;
    }
    return scores;
  }
  function advisorItemStyle(id) {
    const it = I[id], labels = (it.stats || []).map(s => s.label.toLowerCase()).join(' '), desc = (it.desc_ru || '').toLowerCase();
    const hit = re => (desc.match(re) || []).length;
    return {
      attack: 2 * Number(labels.includes('урон')) + 2 * Number(labels.includes('скорость атаки')) + 2 * Number(labels.includes('вампиризм')) + .4 * Number(labels.includes('ловкость')) + .8 * hit(/атакам|атак |крит|проруб|кровотеч/g),
      spell: 3 * Number(labels.includes('усиление заклинаний')) + 2.2 * Number(labels.includes('снижение перезарядки')) + 1.5 * Number(labels.includes('снижение стоимости заклинаний')) + .6 * Number(labels.includes('мана') || labels.includes('восстановление маны')) + .4 * Number(labels.includes('интеллект')) + .7 * hit(/магическ|заклин|способност|радиус/g),
      defense: 1 * Number(labels.includes('здоровье') || labels.includes('восстановление здоровья')) + 1.2 * Number(labels.includes('броня')) + .8 * Number(labels.includes('сопротивление')) + .4 * Number(labels.includes('сила')) + .7 * hit(/лечен|щит|броня|неуязвим/g),
      active: /^(активное:|переключаемое:|использование:)/.test(desc) ? 2 : 0,
    };
  }
  function advisorAffixStyle(a) {
    const t = (a.lines || []).map(l => l.title || '').join(' ').toLowerCase();
    return {
      attack: /скорость атаки|вампиризм|крит|%урон от атаки|урон от атак/.test(t) ? 1 : 0,
      spell: /перезаряд|стоимости маны|радиус|длительность|доп\. уровни|усиление заклинаний|урон|лечени|число/.test(t) ? 1 : 0,
      defense: /сопротивлен|здоров|лечен|броня|уклон|вампиризм|длительность/.test(t) ? 1 : 0,
    };
  }
  function advisorRate(hero, id) {
    const hs = state.matchStats?.heroes?.[hero]; const n = hs?.final_items?.[id] || 0, w = hs?.item_wins?.[id] || 0;
    if (n < 20) return null;
    return Math.round(100 * w / n);
  }
  function heroItemWinrate(hero, id) {
    const hs = state.matchStats?.heroes?.[hero]; const n = hs?.final_items?.[id] || 0, w = hs?.item_wins?.[id] || 0;
    if (!hero || n < 20) return null;
    return { n, w, rate: Math.round(100 * w / n), exact: w / n };
  }
  // Рекомендуем только то, для чего есть достаточно матчей именно у героя.
  // При отсутствии статистики не выдумываем победителя: все варианты остаются
  // нейтральными альтернативами.
  function recommendedBootChoice(ids, hero) {
    let best = null;
    for (const id of ids) {
      const info = heroItemWinrate(hero, id);
      if (info && (!best || info.exact > best.exact)) best = { id, ...info };
    }
    return best ? best.id : null;
  }
  function renderSouvenirAdvisor() {
    const box = $('#souvenirAdvisor'); if (!box) return;
    const s = SOUV_BY_ID[state.advisorId];
    if (!s) {
      box.innerHTML = `<div class="advisor-empty"><span class="advisor-empty-glyph">✦</span><div><b>Собери сборку от сувенира</b><p>Нажми на карточку сувенира ниже. Покажу, какие его собственные примочки усилить, на какие примочки способностей героя и особые усиления смотреть, и какие предметы покупать под этот стиль.</p></div></div>`;
      return;
    }
    const current = advisorHero();
    const compatible = !current || availableForSouvenir(s, current);
    let hero = compatible ? current : '';
    if (!hero && s.availability_kind === 'exclusive' && (s.heroes || []).length === 1) hero = s.heroes[0];
    const native = SOUV_NATIVE_AFFIXES[s.id] || [];
    const text = (s.desc || '').toLowerCase();
    const heroAffixes = hero ? D.affixes.filter(a => a.kind === 'ability' && a.hero === hero) : [];
    const directNames = new Set(heroAffixes.filter(a => a.ability_name && text.includes(a.ability_name.toLowerCase())).map(a => a.ability_name));
    const direct = heroAffixes.filter(a => directNames.has(a.ability_name));
    const rest = heroAffixes.filter(a => !directNames.has(a.ability_name));
    const tracks = souvenirTriple(s, hero);
    const styleChips = Object.entries(tracks).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => `<span class="adv-style-chip">${ADVISOR_TRACKS[k].label}</span>`).join('');
    rest.sort((a, b) => (a.ability_name || '').localeCompare(b.ability_name || '', 'en') || a.id.localeCompare(b.id));
    const picks = direct;
    const pickSet = new Set(picks.map(a => a.id));
    const other = heroAffixes.filter(a => !pickSet.has(a.id));
    const pickHtml = picks.map(a => `<div class="advisor-affix-pick${directNames.has(a.ability_name) ? ' linked' : ''}"><div class="advisor-pick-reason">${directNames.has(a.ability_name) ? 'Связана с эффектом сувенира' : 'Подходит по стилю'}</div>${charmCardHtml(a)}</div>`).join('');
    // Предметы: сначала соответствие стилю сувенира, затем винрейт героя.
    const totals = Object.values(tracks).reduce((a, b) => a + b, 0);
    const pool = hero ? HERO_ITEM_POOLS[hero] : null;
    const picksItems = pool ? pool.items.filter(id => I[id] && iconUrl(id)).map(id => {
      const st = advisorItemStyle(id), fit = totals ? Object.keys(tracks).reduce((sum, k) => sum + tracks[k] * (st[k] || 0), 0) / totals : 0;
      const rate = advisorRate(hero, id); const bonus = rate == null ? 0 : Math.max(-.4, Math.min(.6, (rate - 50) / 30));
      const reasons = Object.keys(tracks).filter(k => tracks[k] > 0 && st[k] > 0).sort((a, b) => tracks[b] * st[b] - tracks[a] * st[a]).slice(0, 2).map(k => ADVISOR_TRACKS[k].label);
      return { id, fit, rate, score: fit + bonus, reasons };
    }).sort((a, b) => b.score - a.score || itemName(a.id).localeCompare(itemName(b.id))).slice(0, 5) : [];
    const itemHtml = picksItems.map(x => `<div class="advisor-item"><span class="advisor-item-icon" data-tip-id="${esc(x.id)}" title="${esc(itemName(x.id))}"><img src="${esc(iconUrl(x.id))}" alt="" loading="lazy"></span><div class="advisor-item-body"><b>${esc(itemName(x.id))}</b><div class="advisor-item-why">${x.reasons.length ? esc(x.reasons.join(' · ')) : 'по винрейту героя'}</div></div><span class="advisor-item-wr${x.rate == null ? ' nd' : x.rate >= 55 ? ' high' : x.rate < 45 ? ' low' : ''}">${x.rate == null ? '—' : x.rate + '%'}</span></div>`).join('');
    const specials = D.affixes.filter(a => a.kind === 'special' && (a.pool === 'Item' || (a.hero && a.hero === hero)));
    const activeItems = picksItems.filter(x => (advisorItemStyle(x.id).active || 0) > 0).length;
    const specialScore = a => a.name === 'Усилитель примочек' ? 10 : a.name === 'Активное заклинание' ? 7 + activeItems : a.name === 'Базовые бонусы предмета' ? 6 : 3;
    specials.sort((a, b) => specialScore(b) - specialScore(a));
    const specialHtml = specials.map(a => `<div class="advisor-special-card"><div class="advisor-special-head"><span class="advisor-special-icon">${a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy">` : '◆'}</span><b>${esc(a.name)}</b><div class="advisor-special-values">${(a.lines || []).map(l => formatLadder(l.values)).join('<br>')}</div></div><p>${esc(ADVISOR_SPECIAL_HINT[a.name] || 'Особая примочка события.')}</p></div>`).join('');
    const heroLabel = hero ? `<span class="adv-hero-tag"><img src="${esc(heroIconUrl(hero))}" alt="" loading="lazy">${esc(hero)}</span>` : '';
    box.innerHTML = `<section class="advisor">
      <div class="advisor-head"><div><div class="eyebrow">Советник под сувенир</div><h3><span class="advisor-title-icon">${s.icon ? `<img src="assets/souvenirs/${esc(s.icon)}" alt="" loading="lazy">` : '✦'}</span>${esc(s.name)}</h3></div><div class="advisor-head-actions">${styleChips}<button type="button" class="advisor-clear" data-clear-advisor="1">Убрать выбор</button></div></div>
      <p class="advisor-summary">${esc(s.desc || '')}</p>
      ${compatible ? '' : `<div class="advisor-warning">Этот сувенир недоступен герою ${esc(current)}. Для подсказок выбери доступный сувенир или смени героя в фильтре.</div>`}
      <div class="advisor-columns">
        <div class="advisor-col advisor-col-native"><h4><i>★</i> Родные примочки сувенира <b>${native.length}</b></h4><p class="advisor-hint">Вставляются в этот сувенир и усиливают именно его эффект. Это первые кандидаты на улучшение.</p><div class="advisor-native-list">${native.map(charmCardHtml).join('') || '<p class="advisor-hint">У этого сувенира нет отдельных примочек.</p>'}</div></div>
        <div class="advisor-col advisor-col-ability"><h4><i>✦</i> Примочки способностей ${hero ? esc(hero) : 'героя'} <b>${heroAffixes.length}</b></h4>${hero ? `<p class="advisor-hint">${direct.length ? 'Выделены только те способности, которые прямо названы в эффекте сувенира. Остальные примочки героя — ниже, без рейтинга.' : 'Прямого упоминания способности в описании сувенира нет. Неподтверждённых связей не выдумываем: все примочки героя — в списке ниже.'}</p>${pickHtml ? `<div class="advisor-pick-grid">${pickHtml}</div>` : ''}${other.length ? `<details class="advisor-all-affixes"${pickHtml ? '' : ' open'}><summary>${pickHtml ? 'Ещё' : 'Все'} примочки способностей героя <b>${other.length}</b></summary><div class="advisor-all-list">${other.map(charmCardHtml).join('')}</div></details>` : ''}` : '<p class="advisor-hint">Укажи героя в фильтре или запусти игру — тогда покажу примочки его способностей.</p>'}</div>
      </div>
      <div class="advisor-buy">
        <div class="advisor-no-stats"><div class="advisor-no-stats-title"><span>◆</span> Честно о подборе предметов</div><p><b>Отдельной статистики «какие предметы покупали с этим сувениром» здесь нет.</b> Публичный API Steam отдаёт героя, результат и финальные предметы, но не сообщает выбранный сувенир. Поэтому по нашим матчам нельзя честно сказать: «с этим сувениром чаще всего заканчивали с такими-то предметами».</p><p>Раньше здесь показывался подбор по словам из описания и характеристикам. Это была <b>не статистика сборок</b>: предметы часто повторялись у разных сувениров. Подбор убран, чтобы не выдавать догадку за наблюдения. Настоящие винрейты на предметах в пуле героя остаются — они общие для героя, без привязки к сувениру.</p></div>
        ${specials.length ? `<div class="advisor-special-wrap"><h5>◆ Особые примочки для обычных предметов — что они делают</h5><div class="advisor-specials">${specialHtml}</div></div>` : ''}
      </div>
      <div class="advisor-foot">Фактические данные: описания и примочки из файлов игры. Связи способностей выделены только при прямом упоминании в эффекте сувенира. Подборок предметов по сувенирам в источнике нет.</div>
    </section>`;
  }
  function renderSouvenirs() {
    const f = state.souvenir; const q = f.q.trim().toLowerCase();
    let rows = D.souvenirs.filter(s => {
      if (q && !SOUV_HAY[s.id].includes(q)) return false;
      if (f.hero && !availableForSouvenir(s, f.hero)) return false;
      if (f.kind === 'exclusive' && s.availability_kind !== 'exclusive') return false;
      if (f.kind === 'shared' && s.availability_kind === 'exclusive') return false;
      return true;
    }).sort((a, b) => a.name.localeCompare(b.name));
    const shown = rows.slice(0, f.limit);
    $('#souvenirResultCount').textContent = rows.length ? `Показано ${shown.length} из ${rows.length}${rows.length !== D.souvenirs.length ? ` · всего в каталоге ${D.souvenirs.length}` : ''}` : 'Ничего не найдено';
    $('#souvenirsList').innerHTML = shown.map(s => {
      const av = souvAvailShort(s); const icon = s.icon ? `assets/souvenirs/${s.icon}` : '';
      const exclusive = s.availability_kind === 'exclusive' && (s.heroes || []).length === 1;
      const heroName = exclusive ? s.heroes[0] : '';
      const heroMini = exclusive ? heroIconUrl(heroName) : '';
      return `<article class="souvenir-card">
        <div class="souvenir-icon">${icon ? `<img src="${esc(icon)}" alt="" loading="lazy">` : esc((s.name || '?').charAt(0))}${heroMini ? `<span class="souvenir-hero-mark" title="${esc('Только для героя: ' + heroName)}"><img src="${esc(heroMini)}" alt="${esc(heroName)}" loading="lazy"></span>` : ''}</div>
        <div class="souvenir-body">
          <h3 class="souvenir-name">${esc(s.name)}</h3>
          ${exclusive ? '' : `<div class="souvenir-availability ${av.cls}" title="${esc(av.title)}">${esc(av.text)}</div>`}
          <p class="souvenir-description">${esc(s.desc)}</p>
        </div>
      </article>`;
    }).join('');
    $('#souvenirsMore').classList.toggle('hidden', shown.length >= rows.length);
    if (shown.length < rows.length) $('#souvenirsMore').textContent = `Показать ещё ${Math.min(80, rows.length - shown.length)}`;
    $('#souvenirsEmpty').classList.toggle('hidden', rows.length > 0);
  }

  // ----- Charms ----------------------------------------------------------------
  const KIND_LABEL = { ability: 'способность', souvenir: 'сувенир', special: 'особая', eldritch: 'жуткая' };
  const KIND_GLYPH = { ability: '✦', souvenir: '★', special: '◆', eldritch: '☠' };
  const KIND_ORDER = { ability: 0, souvenir: 1, special: 2, eldritch: 3 };
  const CHARM_HAY = Object.fromEntries(D.affixes.map(a => [a.id, [a.search || '', a.name, a.ability_name, a.hero, a.souvenir_name, ...(a.lines || []).map(l => l.title)].join(' ').toLowerCase()]));
  function charmAvailable(a, hero) {
    if (!hero) return true;
    if (a.kind === 'ability') return a.hero === hero;
    if (a.kind === 'souvenir') { const s = SOUV_BY_ID[a.souvenir_id]; return s ? availableForSouvenir(s, hero) : true; }
    return true;
  }
  function formatLadder(values) {
    if (!Array.isArray(values) || values.length <= 1) return esc(values?.[0] ?? '');
    return values.map(v => `<span class="${String(v) === '0' ? 'zero' : ''}">${esc(v)}</span>`).join('<span class="arrow"> → </span>');
  }
  function charmCardHtml(a) {
    const lines = (a.lines || []).map(l => `<div class="charm-line"><span class="charm-prop">${esc(l.title)}:</span><span class="charm-values">${formatLadder(l.values)}</span></div>`).join('');
    const hasLadder = (a.lines || []).some(l => Array.isArray(l.values) && l.values.length > 1);
    const hasZero = (a.lines || []).some(l => (l.values || []).some(v => String(v) === '0'));
    let ctx = '', heroMini = '', heroMiniName = '';
    if (a.kind === 'ability') ctx = [a.hero, a.pool ? `пул: ${a.pool}` : ''].filter(Boolean).join(' · ');
    else if (a.kind === 'souvenir') {
      const s = SOUV_BY_ID[a.souvenir_id];
      if (s && s.availability_kind === 'exclusive' && (s.heroes || []).length === 1) {
        heroMiniName = s.heroes[0]; heroMini = heroIconUrl(heroMiniName);
      } else ctx = s ? souvAvailShort(s).text : 'примочка сувенира';
    }
    else if (a.kind === 'special') ctx = 'особая примочка · предметы и торговцы';
    else if (a.kind === 'eldritch') ctx = 'жуткая примочка · появляется на высокой сложности';
    const showOwn = a.own_desc && !a.own_desc.includes('{') && a.kind !== 'eldritch' && a.kind === 'special';
    const charmGlyph = a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy">` : (KIND_GLYPH[a.kind] || '✦');
    return `<article class="charm-card kind-${esc(a.kind)}">
      <div class="charm-glyph${a.icon ? ' has-art' : ''}" aria-hidden="true">${charmGlyph}${heroMini ? `<span class="charm-hero-mark" title="${esc('Только для героя: ' + heroMiniName)}"><img src="${esc(heroMini)}" alt=""></span>` : ''}</div>
      <div class="charm-body">
        <div class="charm-top"><span class="charm-name">${esc(a.name)}</span><span class="charm-badge">${KIND_LABEL[a.kind] || ''}</span></div>
        ${ctx ? `<div class="charm-context">${esc(ctx)}</div>` : ''}
        <div class="charm-lines">${lines}</div>
        ${showOwn ? `<div class="charm-own-desc">${esc(a.own_desc)}</div>` : ''}
        ${a.kind === 'eldritch' && a.own_desc ? `<div class="charm-own-desc">${esc(a.own_desc)}</div>` : ''}
        ${hasLadder ? `<div class="charm-level-note">значения по уровням примочки${hasZero ? ' · 0 — на этом уровне эффекта нет' : ''}</div>` : ''}
      </div>
    </article>`;
  }
  function renderCharms() {
    const f = state.charm; const q = f.q.trim().toLowerCase();
    let rows = D.affixes.filter(a => {
      if (a.kind === 'special' && a.id.includes('support_ability_')) { /* visible under special */ }
      if (f.kind !== 'all' && a.kind !== f.kind) return false;
      if (q && !(CHARM_HAY[a.id] || '').includes(q)) return false;
      if (f.hero && !charmAvailable(a, f.hero)) return false;
      return true;
    }).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.name || '').localeCompare(b.name || '', 'en') || a.id.localeCompare(b.id));
    const shown = rows.slice(0, f.limit);
    $('#charmResultCount').textContent = rows.length ? `Показано ${shown.length} из ${rows.length}${rows.length !== D.affixes.length ? ` · всего ${D.affixes.length}` : ''}` : 'Ничего не найдено';
    $('#charmsList').innerHTML = shown.map(charmCardHtml).join('');
    $('#charmsMore').classList.toggle('hidden', shown.length >= rows.length);
    if (shown.length < rows.length) $('#charmsMore').textContent = `Показать ещё ${Math.min(60, rows.length - shown.length)}`;
    $('#charmsEmpty').classList.toggle('hidden', rows.length > 0);
  }

  // ----- Item picker modal -----------------------------------------------------
  const PICKER_IDS = Object.keys(I).filter(id => I[id] && !I[id].recipe_token && I[id].icon && !id.includes('unknown_antique')).sort((a, b) => itemName(a).localeCompare(itemName(b), 'ru'));
  function renderItemPicker() {
    const q = state.picks.itemSearch.trim().toLowerCase();
    let rows = PICKER_IDS.filter(id => !q || `${itemName(id)} ${itemNameEn(id)} ${id}`.toLowerCase().includes(q));
    const box = $('#itemResults');
    if (!rows.length) { box.innerHTML = `<div class="no-results">Такого предмета нет в списке. Проверьте написание — например, «Mystic Staff» или «Bracer».</div>`; return; }
    box.innerHTML = rows.map(id => {
      const it = I[id]; const img = iconUrl(id); const a = BY_ID[id]; const n = state.manual[id] || 0;
      const cat = a ? (a.kind === 'main' ? 'реликвия' : 'деталь реликвии') : it.recipe ? 'составной' : 'компонент';
      return `<button class="item-row" type="button" data-add-id="${esc(id)}" title="Добавить ${esc(itemName(id))}">
        ${img ? `<img src="${esc(img)}" alt="">` : ''}
        <span class="ir-text"><span class="ir-name">${esc(itemName(id))}<span class="ir-cat">${cat}</span></span><span class="ir-cost">${fmt(it.cost)} з.${n ? ` · уже добавлено: ${n}` : ''}</span></span>
        <span class="ir-add" aria-hidden="true">+</span>
      </button>`;
    }).join('');
  }
  function openItemModal() { $('#itemModal').classList.remove('hidden'); state.picks.itemSearch = ''; $('#itemSearch').value = ''; renderItemPicker(); setTimeout(() => $('#itemSearch').focus(), 30); }
  function closeItemModal() { $('#itemModal').classList.add('hidden'); $('#addItemBtn').focus(); }
  function renderHeroPicker() {
    const q = ($('#heroSearch')?.value || '').trim().toLowerCase();
    const cur = state.recipe.hero || '';
    const arr = allHeroNames().filter(h => !q || h.toLowerCase().includes(q) || (HERO_SLUGS[h] || '').includes(q));
    $('#heroResults').innerHTML = `<button type="button" class="hero-choice hero-choice-none${!cur ? ' selected' : ''}" data-pick-hero=""><span class="hero-choice-icon">∅</span><span class="hero-choice-name">Без героя</span><small>Скрыть пул и рекомендации</small></button>` + arr.map(h => {
      const icon = heroIconUrl(h);
      return `<button type="button" class="hero-choice${cur === h ? ' selected' : ''}" data-pick-hero="${esc(h)}" title="${esc(h)}" aria-label="${esc(h)}"><span class="hero-choice-icon">${icon ? `<img src="${esc(icon)}" alt="" loading="lazy">` : '◆'}</span><span class="hero-choice-name">${esc(h)}</span>${cur === h ? '<span class="hero-choice-check">✓</span>' : ''}</button>`;
    }).join('');
  }
  function openHeroPicker() {
    $('#heroModal').classList.remove('hidden');
    $('#heroSearch').value = '';
    renderHeroPicker();
    setTimeout(() => $('#heroSearch').focus(), 30);
  }
  function closeHeroPicker() { $('#heroModal').classList.add('hidden'); }

  // ----- Detector / GSI bridge -------------------------------------------------
  function setActiveHero(hero) {
    const names = allHeroNames();
    const h = hero && names.includes(hero) ? hero : '';
    state.detectedHero = h || null;
    state.recipe.hero = h; state.souvenir.hero = h; state.charm.hero = h;
    // Цели принадлежат выбранному герою: при смене героя убираем недоступные
    // ему по официальному пулу и его рецептам, а также legacy/битые записи.
    const allowedTargets = state.targetIds.filter(id => isOfferableItem(id, h));
    if (allowedTargets.length !== state.targetIds.length) {
      state.targetIds = allowedTargets; saveTargets();
      if (!state.targetIds.includes(state.shopDemo.focusId)) { state.shopDemo.focusId = state.targetIds[0] || null; state.shopDemo.focusSource = state.shopDemo.focusId ? 'target' : null; }
    }
    if (h) { localStorage.setItem(LS.recipeHero, h); localStorage.setItem(LS.lastHero, h); }
    else { localStorage.setItem(LS.recipeHero, ''); localStorage.removeItem(LS.lastHero); }
    for (const selId of ['#recipeHero', '#souvenirHero', '#charmHero']) { const sel = $(selId); if (sel) sel.value = h; }
    renderInventory(); renderRecipes(); renderSouvenirs(); renderCharms();
    state.shopDemo.page = 0; state.shopDemo.detailId = null;
    renderShopDemo();
    if (state.tab === 'pool') renderPoolTab();
  }
  function applyDetectedHero(hero) {
    if (!hero) return;
    if (hero === state.detectedHero && hero === state.recipe.hero) return;
    if (!allHeroNames().includes(hero)) return;
    setActiveHero(hero);
  }
  function updateDetectorStatus(extra) {
    const dot = $('#detectorStatus .status-dot'); const text = $('#detectorText');
    dot.className = 'status-dot';
    if (!state.monitoring) { dot.classList.add('idle'); text.textContent = 'Авто выключено'; return; }
    const meta = state.autoMeta;
    if (meta.source === 'gsi') {
      dot.classList.add('live'); const n = Object.keys(state.autoCounts).length;
      const aff = meta.affixCount || 0;
      text.textContent = `Точно из игры: ${n ? `${n} ${plural(n, ['предмет', 'предмета', 'предметов'])}` : 'пусто'}${aff ? ` · примочек: ${aff}` : ''}`;
    } else if (meta.source === 'screen') {
      dot.classList.add('screen'); const n = Object.keys(state.autoCounts).length;
      const aff = state.autoMeta.affixCount || 0;
      text.textContent = `С экрана: ${n ? `${n} ${plural(n, ['предмет', 'предмета', 'предметов'])}` : 'пусто'}${aff ? ` · примочек: ${aff}` : ''}`;
    } else if (extra?.message) {
      dot.classList.add('warn'); text.textContent = extra.message;
    } else if (!window.pywebview?.api) {
      dot.classList.add('idle'); text.textContent = 'Ручной ввод';
    } else {
      dot.classList.add('idle'); text.textContent = 'Жду окно Dota 2';
    }
  }
  window.onDetectedInventory = function(payload) {
    if (!state.monitoring) return;
    if (!payload || typeof payload !== 'object') return;
    const src = payload.source || 'screen';
    const counts = {};
    if (payload.counts && typeof payload.counts === 'object') {
      for (const [id, n] of Object.entries(payload.counts)) if (I[id] && Number(n) > 0) counts[id] = Math.max(1, Math.min(9, Number(n) || 0));
    }
    const prevSig = JSON.stringify(state.autoCounts);
    const prevSource = state.autoMeta.source;
    const prevGold = state.autoMeta.gold;
    const prevHero = state.autoMeta.hero;
    state.autoCounts = counts;
    const affixes = {};
    if ((src === 'screen' || src === 'gsi') && payload.affixes && typeof payload.affixes === 'object') {
      for (const [id, rows] of Object.entries(payload.affixes)) {
        if (!I[id] || !Array.isArray(rows)) continue;
    const valid = rows.filter(r => r && AFFIX_META[r.color] && Number.isInteger(Number(r.slot)) && Number(r.slot) >= 0 && Number(r.slot) <= 5)
          .map(r => ({ slot: Number(r.slot), color: r.color }));
        if (valid.length) affixes[id] = valid.slice(0, 30);
      }
    }
    const affixCount = Object.values(affixes).reduce((s, rows) => s + rows.length, 0);
    state.autoMeta = { source: src, ts: payload.ts || Date.now(), hero: payload.hero || null, gold: Number.isFinite(Number(payload.gold)) && payload.gold !== null ? Number(payload.gold) : null, message: payload.message || '', affixes, affixCount };
    state.lastAutoSeen = Date.now();
    if (src !== 'idle' && payload.hero) applyDetectedHero(payload.hero);
    if (src === 'idle') { state.autoMeta.source = ''; updateDetectorStatus(payload); }
    else updateDetectorStatus();
    const metaChanged = src !== prevSource || state.autoMeta.gold !== prevGold || state.autoMeta.hero !== prevHero;
    if (JSON.stringify(counts) !== prevSig || (metaChanged && src === 'gsi')) inventoryChanged(); else { renderInventory(); renderShopDemo(); }
  };
  window.onDetectorMessage = function(payload) {
    if (!payload || !state.monitoring) return;
    state.autoMeta = { ...state.autoMeta, message: payload.message || '' };
    if (!state.autoMeta.source) updateDetectorStatus(payload);
  };
  function shopPoolHtml(hero) {
    if (!hero) return '';
    const h = state.shopStats?.[hero]; if (!h || !h.observations) return '';
    const offers = Object.entries(h.offers || {}).filter(([id]) => I[id]).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.count - a.count || itemName(a.id).localeCompare(itemName(b.id)));
    if (!offers.length) return '';
    return `<section class="build-section build-section-shop"><div class="build-section-head"><h3>Магазин · ${esc(hero)}</h3><span class="shop-observations">наблюдений: ${h.observations}</span><b>${offers.length}</b></div><div class="shop-pool-grid">${offers.map(o => `<span class="shop-offer" data-tip-id="${esc(o.id)}" title="${esc(itemName(o.id))} · предложен ${o.count} ${plural(o.count, ['раз', 'раза', 'раз'])}"><img src="${esc(iconUrl(o.id))}" alt=""><b>×${o.count}</b></span>`).join('')}</div></section>`;
  }
  async function refreshShopStats() {
    const api = window.pywebview?.api; if (!api?.get_shop_stats) return;
    try {
      const data = await api.get_shop_stats();
      if (data && typeof data === 'object') { state.shopStats = data.heroes || {}; renderBuild(); renderPoolTab(); }
    } catch (e) {}
  }
  function renderPoolTab() {
    const box = $('#poolContent'); if (!box) return;
    const hero = state.detectedHero || state.recipe.hero || '';
    const html = hero ? shopPoolHtml(hero) : '';
    box.innerHTML = html || `<div class="build-empty build-empty-simple"><div><h3>${hero ? 'Наблюдений магазина для этого героя пока нет' : 'Герой пока не определён'}</h3><p>Открывай магазин в Dota при включённом «Авто» — предложения появятся здесь сами.</p></div></div>`;
    const mbox = $('#matchStatsContent'); if (mbox) mbox.innerHTML = matchStatsHtml(hero);
  }
  function finalItemIcons(items, cls = 'shop-offer') {
    return Object.entries(items || {}).filter(([id]) => !id.startsWith('#') && I[id] && iconUrl(id)).sort((a, b) => b[1] - a[1] || itemName(a[0]).localeCompare(itemName(b[0]))).map(([id, count]) => `<span class="${cls}" data-tip-id="${esc(id)}" title="${esc(itemName(id))} · в финале ${count} ${plural(count, ['раз', 'раза', 'раз'])}"><img src="${esc(iconUrl(id))}" alt=""><b>×${count}</b></span>`).join('');
  }
  function matchStatsHtml(hero) {
    const m = state.matchStats;
    const stamp = m?.updated_at ? new Date(m.updated_at * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    let html = `<section class="build-section match-section"><div class="build-section-head"><h3>Финальные сборки из матчей</h3><button type="button" class="match-refresh" data-match-refresh="1"${state.matchRefreshBusy ? ' disabled' : ''}>${state.matchRefreshBusy ? 'Обновляю…' : 'Обновить из OpenDota'}</button></div>`;
    if (state.matchNotice) html += `<div class="match-notice">${esc(state.matchNotice)}</div>`;
    if (!m) return html + '<div class="match-source">Загружаю историю…</div></section>';
    html += `<div class="match-source">${esc(m.source || 'OpenDota')} · ${fmt(m.matches)} ${plural(m.matches, ['матч', 'матча', 'матчей'])} с 4 игроками${stamp ? ` · обновлено ${esc(stamp)}` : ''}</div>`;
    const h = hero ? m.heroes?.[hero] : null;
    const official = hero ? window.CARNIVAL_ITEM_POOLS?.heroes?.[hero] : null;
    if (official) {
      const poolIcons = (ids, cls) => ids.filter(id => I[id] && iconUrl(id)).map(id => `<span class="shop-offer official-offer ${cls}" data-tip-id="${esc(id)}" title="${esc(itemName(id))}"><img src="${esc(iconUrl(id))}" alt="" loading="lazy"></span>`).join('');
      html += `<details class="match-all official-pool" open><summary>Пул героя из файлов игры <b>${official.items.filter(id => I[id]).length + official.antiques.filter(id => I[id]).length}</b></summary><div class="official-row"><span class="official-label">Предметы</span><div class="shop-pool-grid match-grid">${poolIcons(official.items, 'official-item')}</div></div><div class="official-row"><span class="official-label">Реликвии</span><div class="shop-pool-grid match-grid">${poolIcons(official.antiques, 'official-relic')}</div></div></details>`;
    }
    if (hero) {
      if (h) {
        const unknown = Object.entries(h.final_items || {}).filter(([id]) => id.startsWith('#')).reduce((s, [, n]) => s + n, 0);
        const mine = m.my_heroes?.[hero];
        html += `<div class="match-hero"><h4>${esc(hero)}</h4><span>${h.games} ${plural(h.games, ['игра', 'игры', 'игр'])} у всех участников · побед ${h.wins}${mine ? ` · твоих забегов ${mine.games}, побед ${mine.wins}` : ''}</span></div><div class="shop-pool-grid match-grid">${finalItemIcons(h.final_items)}</div>`;
        if (unknown) html += `<div class="match-unknown">Ещё ${unknown} ${plural(unknown, ['финальный слот', 'финальных слота', 'финальных слотов'])} — событийные предметы, которых OpenDota пока не умеет называть. Они не потеряны, но в иконках ниже не показаны.</div>`;
      } else html += `<div class="match-missing-hero">В загруженных матчах у героя ${esc(hero || '—')} финальных сборок пока нет.</div>`;
    }
    const seen = m.all_final_items || {};
    const observedCount = Object.keys(seen).filter(id => !id.startsWith('#') && I[id]).length;
    const missing = Object.keys(I).filter(id => !id.startsWith('item_recipe_') && !Object.prototype.hasOwnProperty.call(seen, id));
    html += `<details class="match-all"><summary>Все встретившиеся финальные предметы <b>${observedCount}</b></summary><div class="shop-pool-grid match-grid match-all-grid">${finalItemIcons(seen)}</div></details>`;
    html += `<details class="match-all"><summary>Ни разу не встретились в финале <b>${missing.length}</b></summary><p class="match-caveat">Только по собранной выборке матчей. Редкий предмет или другой стиль сборки могли просто не попасться.</p><div class="match-missing-grid">${missing.map(id => `<span class="match-absent" data-tip-id="${esc(id)}" title="${esc(itemName(id))}"><img src="${esc(iconUrl(id))}" alt="" loading="lazy"></span>`).join('')}</div></details>`;
    return html + '</section>';
  }
  const LIVE_STATUS_URL = 'https://momdota2.ru/live-status.json';
  const LIVE_LOCALES = { ru: 'ru-RU', en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR' };
  let liveStatus = null, liveStatusAttemptAt = 0, liveStatusInFlight = false, liveStatusExpiredFetchAt = 0, settingsStatsTimer = 0;
  function parseNextUpdate(value) {
    if (!value) return null;
    const t = Date.parse(String(value));
    return Number.isFinite(t) ? t : null;
  }
  function renderSettingsMatchStats() {
    const countEl = $('#settingsMatchCount'), nextBox = $('#settingsMatchNext'), nextText = $('#settingsMatchNextText');
    if (!countEl || !nextBox || !nextText) return;
    const local = Number(state.matchStats?.matches);
    const fallback = Number(liveStatus?.matches);
    const count = Number.isFinite(local) && local >= 0 ? local : Number.isFinite(fallback) && fallback >= 0 ? fallback : null;
    countEl.textContent = count == null ? '—' : fmt(count);
    nextBox.classList.remove('is-waiting', 'is-updating');
    const nextAt = liveStatus && liveStatus.next_at ? liveStatus.next_at : null;
    if (!nextAt) {
      nextBox.classList.add('is-waiting');
      nextText.textContent = 'Время обновления уточняется';
      return;
    }
    const delta = nextAt - Date.now();
    if (delta <= 0) {
      nextBox.classList.add('is-updating');
      nextText.textContent = 'Обновляется…';
      return;
    }
    const totalMin = Math.ceil(delta / 60000);
    if (totalMin >= 24 * 60) {
      const lang = window.CARNIVAL_LANG || 'ru';
      let dt;
      try { dt = new Intl.DateTimeFormat(LIVE_LOCALES[lang] || 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(nextAt)); }
      catch (_) { dt = new Date(nextAt).toLocaleString(); }
      nextText.textContent = `Следующее обновление: ${dt}`;
      return;
    }
    const hours = Math.floor(totalMin / 60), mins = totalMin % 60;
    if (hours > 0) nextText.textContent = mins > 0 ? `Следующее обновление через ${hours} ч ${mins} мин` : `Следующее обновление через ${hours} ч`;
    else nextText.textContent = `Следующее обновление через ${Math.max(1, totalMin)} мин`;
  }
  async function refreshLiveStatus(force = false) {
    const api = window.pywebview?.api;
    if (!api?.get_live_status) return liveStatus;
    const now = Date.now();
    if (liveStatusInFlight) return liveStatus;
    if (!force && liveStatus && now - liveStatusAttemptAt < 60000) return liveStatus;
    liveStatusInFlight = true; liveStatusAttemptAt = now;
    try {
      const res = await api.get_live_status(Boolean(force));
      if (res && res.ok !== false) {
        const data = res.data && typeof res.data === 'object' ? res.data : res;
        const nextAt = parseNextUpdate(data.next_update_at);
        if (nextAt != null) {
          liveStatus = { ...data, next_at: nextAt };
          if (nextAt > Date.now()) liveStatusExpiredFetchAt = 0;
        } else if (!(force && liveStatus && liveStatus.next_at && liveStatus.next_at <= Date.now())) {
          liveStatus = null;
        }
      } else if (!(force && liveStatus && liveStatus.next_at && liveStatus.next_at <= Date.now())) {
        liveStatus = null;
      }
    } catch (_) {
      if (!(force && liveStatus && liveStatus.next_at && liveStatus.next_at <= Date.now())) liveStatus = null;
    }
    liveStatusInFlight = false;
    renderSettingsMatchStats();
    return liveStatus;
  }
  function maybeRefreshLiveStatus() {
    if (liveStatusInFlight) return;
    const now = Date.now();
    const nextAt = liveStatus?.next_at;
    if (nextAt && nextAt <= now) {
      if (now - liveStatusExpiredFetchAt >= 60000) { liveStatusExpiredFetchAt = now; refreshLiveStatus(true); }
    } else if (!liveStatus || now - liveStatusAttemptAt >= 60000) {
      refreshLiveStatus(false);
    }
  }
  function stopSettingsStats() {
    if (settingsStatsTimer) { clearInterval(settingsStatsTimer); settingsStatsTimer = 0; }
  }
  function startSettingsStats() {
    renderSettingsMatchStats();
    stopSettingsStats();
    settingsStatsTimer = setInterval(() => {
      renderSettingsMatchStats();
      if (!$('#settingsModal')?.classList.contains('hidden')) maybeRefreshLiveStatus(); else stopSettingsStats();
    }, 1000);
    maybeRefreshLiveStatus();
  }
  async function refreshMatchStats(force = false) {
    const api = window.pywebview?.api; if (!api) return;
    try {
      if (force) {
        if (!api.refresh_matches) return;
        state.matchRefreshBusy = true; state.matchNotice = ''; renderPoolTab();
        const data = await api.refresh_matches();
        state.matchStats = data; if (data && data.ok === false) state.matchNotice = data.message || 'OpenDota временно недоступна';
      } else if (api.get_match_stats) {
        const data = await api.get_match_stats(); if (data && typeof data === 'object') state.matchStats = data;
      }
    } catch (e) { state.matchNotice = 'Не удалось обновить историю матчей'; }
    state.matchRefreshBusy = false; renderPoolTab(); renderSettingsMatchStats();
    if (state.tab === 'build') renderBuild();
    if (state.tab === 'souvenirs') renderSouvenirs();
    renderShopDemo();
  }
  function renderDonation() {
    const cfg = window.CARNIVAL_DONATION || {};
    const methods = Array.isArray(cfg.methods) ? cfg.methods.filter(m => m && ((m.kind === 'link' && /^https:\/\//i.test(m.url || '')) || (m.kind === 'crypto' && m.value))) : [];
    const btn = $('#donateBtn'); if (btn) btn.classList.toggle('hidden', !cfg.enabled || !methods.length);
    const shopBtn = $('#shopDonateBtn'); if (shopBtn) shopBtn.classList.toggle('hidden', cfg.enabled === false);
    const box = $('#supportBody'); if (!box) return;
    let html = `<img class="support-art" src="assets/iskra/support.png" alt=""><p class="support-intro">${esc(cfg.intro || 'Понравилось приложение? Поддержи разработку.')}</p>`;
    if (methods.length) {
      html += `<div class="support-methods">${methods.map(m => m.kind === 'link'
        ? `<a class="support-method" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(m.label || 'Страница поддержки')} ↗</b></a>`
        : `<div class="support-method"><b>${esc(m.label || 'Публичный кошелёк')}</b><code>${esc(m.value)}</code></div>`).join('')}</div>`;
    } else {
      html += `<div class="support-empty"><span class="support-empty-mark">♥</span><div><b>Реквизиты пока не опубликованы</b><small>Здесь появятся только публичные способы поддержки. Загляни сюда после следующего обновления.</small></div></div>`;
    }
    html += `<div class="support-privacy"><span>◇</span><p>${esc(cfg.privacy || 'Никаких номеров карт, телефонов и личных данных.')}</p></div>`;
    box.innerHTML = html;
  }
  function saveWishlist() { localStorage.setItem(LS.wishlist, JSON.stringify([...state.wishlist])); }
  function renderWishPicker() {
    const box = $('#wishResults'); if (!box) return;
    const q = ($('#wishSearch')?.value || '').trim().toLowerCase();
    const rows = A.filter(a => !q || a.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    if (!rows.length) { box.innerHTML = '<div class="no-results">Такой реликвии нет в списке.</div>'; return; }
    box.innerHTML = rows.map(a => {
      const on = state.wishlist.has(a.id);
      const img = iconUrl(a.id);
      return `<button type="button" class="item-row wish-row${on ? ' wished' : ''}" data-wish-id="${esc(a.id)}" aria-pressed="${on}">
        ${img ? `<img src="${esc(img)}" alt="">` : ''}<span class="ir-text"><span class="ir-name">${esc(a.name)}</span><span class="ir-cost">${fmt(a.cost)} з.</span></span><span class="wish-check">${on ? '★' : '☆'}</span></button>`;
    }).join('');
  }
  function openWishModal() { const inp = $('#wishSearch'); if (inp) inp.value = ''; renderWishPicker(); $('#wishModal').classList.remove('hidden'); if (inp) inp.focus(); }
  let updateInfo = null, updateBusy = false, notifiedUpdate = '', updateTimer = 0;
  let updateCheckBusy = false, updateDownloadBusy = false, updateInstallBusy = false, updateProgressTimer = 0;
  let updateStaged = null, updateDismissedVersion = '', updatePromptOpen = false, updatePromptVersion = '', updatePromptReturnFocus = null;
  function updateVersionParts(v) { const m = String(v || '').match(/\d+/g); return m ? m.map(Number) : []; }
  function updateVersionNewer(a, b) {
    const x = updateVersionParts(a), y = updateVersionParts(b);
    if (!x.length) return false;
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
    return false;
  }
  function updateBadgeVersion() { return ($('#shopVersionBadge')?.textContent || '').trim().replace(/^v/i, ''); }
  function updateStagedUsable(obj) {
    if (!obj || typeof obj !== 'object' || !obj.version || obj.ok === false || obj.staged === false || obj.ready === false) return false;
    const cur = updateBadgeVersion();
    return !cur || updateVersionNewer(String(obj.version), cur);
  }
  function setUpdateButton(text, cls = '', hintText = null) {
    const btn = $('#updateBtn'), label = $('#updateBtnText'), shopBtn = $('#shopUpdateBtn'), hint = $('#shopUpdateHint');
    const classes = ['has-update', 'busy', 'update-error', 'update-ready', 'is-downloading', 'is-checking', 'version-only', 'update-available'];
    const list = String(cls || '').split(/\s+/).filter(Boolean);
    if (btn && label) {
      label.textContent = text; btn.classList.remove(...classes); list.forEach(c => btn.classList.add(c)); btn.title = text;
    }
    if (shopBtn) {
      shopBtn.classList.remove(...classes); list.forEach(c => shopBtn.classList.add(c)); shopBtn.title = text;
      if (hint) hint.textContent = hintText == null ? '' : hintText;
    }
  }
  function showUpdateReadyState() {
    if (!updateStaged || !updateStagedUsable(updateStaged)) { updateStaged = null; return; }
    const version = String(updateStaged.version);
    setUpdateButton(`Обновление v${version} готово`, 'has-update update-ready', `v${version} готово · установить`);
    const shopBtn = $('#shopUpdateBtn'); if (shopBtn) shopBtn.title = `Обновление v${version} загружено`;
  }
  function showUpdateError(message, download = false) {
    const text = message || (download ? 'Не удалось загрузить обновление. Попробуй ещё раз.' : 'Не удалось проверить обновление');
    setUpdateButton(download ? 'Повторить обновление' : 'Повторить проверку', 'update-error', download ? 'Повторить обновление' : 'Повторить проверку');
    const btn = $('#shopUpdateBtn'); if (btn) btn.title = text;
  }
  function updateProgressText(p) {
    const raw = p && p.active !== false ? Number(p.percent) : NaN;
    const pct = Number.isFinite(raw) ? Math.max(0, Math.min(99, Math.round(raw))) : null;
    setUpdateButton(pct != null ? `Скачиваю обновление… ${pct}%` : 'Скачиваю обновление…', 'busy is-downloading', pct != null ? `Загрузка… ${pct}%` : 'Загрузка…');
  }
  function stopUpdateProgress() { if (updateProgressTimer) { clearTimeout(updateProgressTimer); updateProgressTimer = 0; } }
  function startUpdateProgress() {
    stopUpdateProgress();
    const api = window.pywebview?.api; if (!api?.get_update_progress) return;
    const poll = async () => {
      if (!updateDownloadBusy) return;
      try { const p = await api.get_update_progress(); if (updateDownloadBusy && p) updateProgressText(p); } catch (_) {}
      if (updateDownloadBusy) updateProgressTimer = setTimeout(poll, 250);
    };
    updateProgressTimer = setTimeout(poll, 120);
  }
  function showUpdatePrompt(version, opts = {}) {
    version = String(version || '');
    if (!updateStaged || String(updateStaged.version) !== version) return;
    if (!opts.manual && updateDismissedVersion === version) return;
    const modal = $('#updateReadyModal'); if (!modal) return;
    if (updatePromptOpen && updatePromptVersion === version) { if (opts.manual) $('#updateInstallNow')?.focus(); return; }
    updatePromptOpen = true; updatePromptVersion = version;
    const active = document.activeElement;
    updatePromptReturnFocus = active && active !== document.body && modal.contains(active) === false ? active : $('#shopUpdateBtn');
    const title = $('#updateReadyTitle'); if (title) title.textContent = `Обновление v${version} загружено`;
    const q = $('#updateReadyQuestion'); if (q) q.textContent = 'Установить сейчас?';
    ['#updateInstallNow', '#updateInstallLater'].forEach(s => { const b = $(s); if (b) b.disabled = false; });
    const closeBtn = modal.querySelector('.modal-close'); if (closeBtn) closeBtn.disabled = false;
    modal.classList.remove('hidden');
    requestAnimationFrame(() => { try { $('#updateInstallNow')?.focus(); } catch (_) {} });
  }
  function hideUpdatePrompt(restoreFocus = true) {
    const modal = $('#updateReadyModal'); if (!modal) return;
    modal.classList.add('hidden'); updatePromptOpen = false; updatePromptVersion = '';
    if (restoreFocus) setTimeout(() => {
      const f = updatePromptReturnFocus && updatePromptReturnFocus.isConnected ? updatePromptReturnFocus : $('#shopUpdateBtn');
      try { f?.focus(); } catch (_) {}
    }, 0);
  }
  async function deferUpdatePrompt() {
    if (!updatePromptOpen && !updateStaged) return;
    const version = updatePromptVersion || String(updateStaged?.version || '');
    if (version) updateDismissedVersion = version;
    hideUpdatePrompt(true);
    const api = window.pywebview?.api;
    try { if (api?.defer_update) await api.defer_update(version); } catch (_) {}
    if (updateStaged && updateStagedUsable(updateStaged)) showUpdateReadyState();
  }
  async function confirmUpdateInstall() {
    const api = window.pywebview?.api;
    if (!api?.install_update) { toast('Обновление доступно в настольном приложении.'); return; }
    if (updateInstallBusy) return;
    updateInstallBusy = true;
    const modal = $('#updateReadyModal');
    const controls = ['#updateInstallNow', '#updateInstallLater'].map(s => $(s)); if (modal) controls.push(modal.querySelector('.modal-close'));
    controls.forEach(b => { if (b) b.disabled = true; });
    setUpdateButton('Устанавливаю…', 'busy', 'Устанавливаю…');
    try {
      const res = await api.install_update();
      if (res?.ok) {
        setUpdateButton('Перезапускаю приложение…', 'busy', 'Перезапуск…');
        const q = $('#updateReadyQuestion'); if (q) q.textContent = 'Перезапускаю приложение…';
        toast(res.message || 'Обновление установлено. Перезапускаю…');
        return;
      }
      updateInstallBusy = false;
      if (res?.invalid) {
        updateStaged = null; hideUpdatePrompt(false);
        showUpdateError(res.message || 'Не удалось установить обновление', true);
        toast(res.message || 'Не удалось установить обновление');
        return;
      }
      controls.forEach(b => { if (b) b.disabled = false; });
      toast(res?.message || 'Не удалось установить обновление');
    } catch (_) {
      updateInstallBusy = false; controls.forEach(b => { if (b) b.disabled = false; });
      toast('Не удалось установить обновление');
    }
  }
  async function loadStagedUpdate() {
    const api = window.pywebview?.api; if (!api?.get_staged_update) return false;
    try {
      const res = await api.get_staged_update();
      if (updateStagedUsable(res)) {
        updateStaged = { ...res, version: String(res.version) };
        showUpdateReadyState();
        if (updateDismissedVersion !== updateStaged.version) showUpdatePrompt(updateStaged.version);
        return true;
      }
    } catch (_) {}
    updateStaged = null;
    return false;
  }
  async function startUpdateDownload() {
    const api = window.pywebview?.api;
    if (!api?.download_update) { showUpdateError('Обновление доступно в настольном приложении.', true); return; }
    if (updateDownloadBusy || updateInstallBusy) return;
    const latest = updateInfo?.latest ? String(updateInfo.latest) : '';
    if (updateStaged && updateStagedUsable(updateStaged) && (!latest || updateStaged.version === latest)) {
      showUpdateReadyState();
      if (updateDismissedVersion !== updateStaged.version) showUpdatePrompt(updateStaged.version);
      return;
    }
    updateDownloadBusy = true; updateStaged = null; updateDismissedVersion = '';
    setUpdateButton('Скачиваю обновление…', 'busy is-downloading', 'Загрузка…');
    startUpdateProgress();
    try {
      const res = await api.download_update();
      stopUpdateProgress(); updateDownloadBusy = false;
      if (res?.ok && updateStagedUsable(res)) {
        updateStaged = { ...res, version: String(res.version) };
        showUpdateReadyState(); showUpdatePrompt(updateStaged.version);
        return;
      }
      if (res?.up_to_date) {
        updateInfo = { ok: true, current: res.current || updateBadgeVersion(), latest: res.latest || '', update_available: false };
        setUpdateButton('', 'version-only', '');
        const doneBtn = $('#shopUpdateBtn'); if (doneBtn) doneBtn.title = `Версия ${res.current || updateBadgeVersion()} — последняя`;
        return;
      }
      showUpdateError(res?.message || 'Не удалось загрузить обновление. Попробуй ещё раз.', true);
      toast(res?.message || 'Не удалось загрузить обновление. Попробуй ещё раз.');
    } catch (_) {
      stopUpdateProgress(); updateDownloadBusy = false;
      showUpdateError('Не удалось загрузить обновление. Попробуй ещё раз.', true);
      toast('Не удалось загрузить обновление. Попробуй ещё раз.');
    }
  }
  async function checkUpdate(silent = false) {
    const api = window.pywebview?.api;
    if (!api?.check_update) { if (!silent) toast('Обновление доступно в настольном приложении.'); return null; }
    if (updateCheckBusy || updateDownloadBusy || updateInstallBusy) return null;
    updateCheckBusy = true;
    const keepReady = Boolean(updateStaged && updateStagedUsable(updateStaged));
    if (!keepReady) setUpdateButton('Проверяю обновление…', 'busy is-checking', 'Проверяем…');
    try {
      const res = await api.check_update();
      if (res?.current) { const badge = $('#shopVersionBadge'); if (badge) badge.textContent = 'v' + res.current; }
      if (res?.ok && updateStaged && updateStagedUsable(updateStaged) && res.latest && updateStaged.version === String(res.latest)) {
        updateInfo = res; updateCheckBusy = false; showUpdateReadyState();
        if (updateDismissedVersion !== updateStaged.version) showUpdatePrompt(updateStaged.version);
        return updateInfo;
      }
      if (res?.ok && res.update_available) {
        updateInfo = res; updateCheckBusy = false;
        setUpdateButton(`Обновить до ${res.latest}`, 'has-update update-available', `Доступно v${res.latest} · обновить`);
        await startUpdateDownload();
        return updateInfo;
      }
      updateCheckBusy = false;
      if (updateStaged && updateStagedUsable(updateStaged)) { showUpdateReadyState(); return updateInfo; }
      if (res?.ok) {
        updateInfo = res;
        setUpdateButton('', 'version-only', '');
        const btn = $('#shopUpdateBtn'); if (btn) btn.title = 'Версия ' + res.current + ' — последняя. Нажми, чтобы проверить ещё раз';
      } else {
        // Фоновая проверка могла не дойти до GitHub (нет сети/релиз ещё не опубликован).
        // Не пугаем пользователя ошибкой в обычной кнопке: она снова показывает только версию.
        setUpdateButton('', 'version-only', '');
        const btn = $('#shopUpdateBtn'); if (btn) btn.title = 'Версия ' + (res?.current || updateBadgeVersion()) + ' — не удалось проверить обновление. Нажми, чтобы повторить';
        if (!silent) toast(res?.message || 'Не удалось проверить обновление');
      }
      return res?.ok ? updateInfo : null;
    } catch (_) {
      updateCheckBusy = false;
      if (updateStaged && updateStagedUsable(updateStaged)) { showUpdateReadyState(); return updateInfo; }
      setUpdateButton('', 'version-only', '');
      const btn = $('#shopUpdateBtn'); if (btn) btn.title = 'Версия ' + updateBadgeVersion() + ' — не удалось проверить обновление. Нажми, чтобы повторить';
      if (!silent) toast('Не удалось проверить обновление');
      return null;
    }
  }
  async function updateButtonClick() {
    const api = window.pywebview?.api;
    if (!api) { toast('Обновление доступно в настольном приложении.'); return; }
    if (updateInstallBusy || updateDownloadBusy || updateCheckBusy) return;
    if (updateStaged && updateStagedUsable(updateStaged)) {
      showUpdateReadyState(); showUpdatePrompt(updateStaged.version, { manual: true }); return;
    }
    await checkUpdate(false);
  }
  async function initBridge() {
    if (!window.pywebview?.api) return;
    try { if (window.pywebview.api.set_language) await window.pywebview.api.set_language(window.CARNIVAL_LANG || 'ru'); } catch (_) {}
    try {
      const status = await window.pywebview.api.start_monitor(Boolean(state.monitoring));
      if (status && typeof status === 'object') {
        if (status.message && !state.autoMeta.source) updateDetectorStatus(status);
      }
    } catch (e) { updateDetectorStatus({ message: 'Авто недоступно' }); }
    await loadStagedUpdate();
    checkUpdate(true);
    if (!updateTimer) updateTimer = setInterval(() => { if (!updateCheckBusy && !updateDownloadBusy && !updateInstallBusy) checkUpdate(true); }, 30 * 60 * 1000);
    refreshShopStats();
    refreshMatchStats();
    refreshLiveStatus(false);
  }
  window.addEventListener('pywebviewready', initBridge);

  // ----- Setup & events --------------------------------------------------------
  function allHeroNames() { return Object.keys(HERO_ITEM_POOLS).sort((a, b) => a.localeCompare(b, 'en')); }
  function populateHeroSelects() {
    const arr = allHeroNames();
    const cur = arr.includes(state.recipe.hero) ? state.recipe.hero : '';
    state.recipe.hero = cur; state.souvenir.hero = cur; state.charm.hero = cur;
    for (const selId of ['#recipeHero', '#souvenirHero', '#charmHero']) {
      const sel = $(selId);
      sel.innerHTML = '<option value="">Все герои</option>' + arr.map(h => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
      sel.value = cur;
    }
  }
  function bindEvents() {
    document.addEventListener('mouseover', e => {
      const el = e.target.closest('[data-tip-id],[data-tip-fee]');
      if (!el) { hideItemTip(); return; }
      if (el === tipTarget) return;
      tipTarget = el; showItemTip(el, e.clientX, e.clientY);
    });
    document.addEventListener('mousemove', e => {
      if (!tipTarget) return;
      if (!tipTarget.isConnected) { hideItemTip(); return; }
      positionItemTip(e.clientX, e.clientY);
    });
    document.documentElement.addEventListener('mouseleave', hideItemTip);
    window.addEventListener('scroll', hideItemTip, true);
    window.addEventListener('blur', hideItemTip);
    window.addEventListener('resize', positionEvoPopovers);
    document.addEventListener('click', e => { if (e.target.closest('[data-match-refresh]')) refreshMatchStats(true); });
    $$('.tab').forEach(btn => btn.addEventListener('click', () => activateTab(btn.dataset.tab)));
    $('#wishOpenBtn')?.addEventListener('click', openWishModal);
    $('#buildDashboard').addEventListener('click', e => {
      const targetPick = e.target.closest('[data-select-target]');
      if (targetPick) {
        toggleTarget(targetPick.dataset.selectTarget); return;
      }
      const wishOpen = e.target.closest('[data-wish-open]'); if (wishOpen) { openWishModal(); return; }
      const evoShowAll = e.target.closest('[data-evo-show-all]'); if (evoShowAll) { state.inventoryEvo = null; renderInventory(); renderBuild(); return; }
      if (e.target.closest('.evo-req')) return; // на значке детали только подсказка, без раскрытия
      const evoGoal = e.target.closest('[data-evo-goal]'); if (evoGoal) { const key = evoGoal.dataset.evoGoal; const wasOpen = state.expandedGoals.has(key); state.expandedGoals.clear(); if (!wasOpen) state.expandedGoals.add(key); renderBuild(); return; }
      const evoToggle = e.target.closest('[data-evo-toggle]'); if (evoToggle) { const key = evoToggle.dataset.evoToggle; if (state.expandedEvo.has(key)) state.expandedEvo.delete(key); else state.expandedEvo.add(key); renderBuild(); return; }
      const closeDetail = e.target.closest('[data-close-relic]'); if (closeDetail) { state.expandedRelic = null; renderRecipes(); return; }
      const node = e.target.closest('[data-toggle-node]'); if (node) { const key = node.dataset.toggleNode; if (state.expandedNodes.has(key)) state.expandedNodes.delete(key); else state.expandedNodes.add(key); renderRecipes(); return; }
      const variants = e.target.closest('[data-toggle-variants]'); if (variants) { const id = variants.dataset.toggleVariants; if (state.expandedVariants.has(id)) state.expandedVariants.delete(id); else state.expandedVariants.add(id); renderRecipes(); return; }
      const addRecipe = e.target.closest('[data-add-recipe]'); if (addRecipe) { addManual(addRecipe.dataset.addRecipe); return; }
      const add = e.target.closest('[data-build-add]'); if (add) { openItemModal(); return; }
      const catalog = e.target.closest('[data-open-catalog]'); if (catalog) { activateTab('recipes'); return; }
      const advisorJump = e.target.closest('[data-open-advisor]'); if (advisorJump) { activateTab('souvenirs'); setTimeout(() => $('#souvenirAdvisor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40); return; }
      const next = e.target.closest('[data-next-evo]'); if (next) { openRelicDetail(next.dataset.nextParent, next.dataset.nextEvo); return; }
      const relic = e.target.closest('[data-open-relic]'); if (relic) openRelicDetail(relic.dataset.openRelic);
    });
    $('#recipeSearch').addEventListener('input', e => { state.recipe.q = e.target.value; renderRecipes(); });
    $('#recipeHero').addEventListener('change', e => setActiveHero(e.target.value));
    $$('#recipeKind button').forEach(b => b.addEventListener('click', () => { state.recipe.kind = b.dataset.kind; $$('#recipeKind button').forEach(x => x.classList.toggle('active', x === b)); renderRecipes(); }));
    $('#recipeReadyOnly').addEventListener('click', e => { state.recipe.readyOnly = !state.recipe.readyOnly; e.currentTarget.setAttribute('aria-pressed', String(state.recipe.readyOnly)); renderRecipes(); });
    $('#quickNowBtn').addEventListener('click', () => { state.recipe.quick = state.recipe.quick === 'now' ? '' : 'now'; renderRecipes(); });
    $('#quickViaBtn').addEventListener('click', () => { state.recipe.quick = state.recipe.quick === 'via' ? '' : 'via'; renderRecipes(); });
    $('#quickPathBtn').addEventListener('click', () => { state.recipe.quick = state.recipe.quick === 'path' ? '' : 'path'; renderRecipes(); });
    $('#recipesList').addEventListener('click', e => {
      const closeDetail = e.target.closest('[data-close-relic]'); if (closeDetail) { state.expandedRelic = null; renderRecipes(); return; }
      const openRelic = e.target.closest('[data-open-relic]'); if (openRelic) { state.expandedRelic = openRelic.dataset.openRelic; renderRecipes(); const detail = $('#relicDetail .relic-detail'); if (detail) detail.scrollIntoView({ block: 'nearest' }); return; }
      const node = e.target.closest('[data-toggle-node]'); if (node) { const key = node.dataset.toggleNode; if (state.expandedNodes.has(key)) state.expandedNodes.delete(key); else state.expandedNodes.add(key); renderRecipes(); return; }
      const variants = e.target.closest('[data-toggle-variants]'); if (variants) { const id = variants.dataset.toggleVariants; if (state.expandedVariants.has(id)) state.expandedVariants.delete(id); else state.expandedVariants.add(id); renderRecipes(); return; }
      const add = e.target.closest('[data-add-recipe]'); if (add) { addManual(add.dataset.addRecipe); }
    });
    $('#recipesList').addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const node = e.target.closest('[data-toggle-node]'); if (!node) return;
      e.preventDefault(); const key = node.dataset.toggleNode; if (state.expandedNodes.has(key)) state.expandedNodes.delete(key); else state.expandedNodes.add(key); renderRecipes();
      const again = $$('#recipesList [data-toggle-node]').find(el => el.dataset.toggleNode === key); if (again) again.focus();
    });
    $('#invChips').addEventListener('click', e => {
      const rm = e.target.closest('[data-remove-id]'); if (rm) { removeManual(rm.dataset.removeId); return; }
      const chip = e.target.closest('[data-inv-evolve]'); if (!chip) return;
      const id = chip.dataset.invEvolve;
      state.inventoryEvo = state.inventoryEvo === id ? null : id;
      renderInventory();
      renderRecipes();
      requestAnimationFrame(() => {
        hideItemTip();
        const card = $$('.evo-card').find(c => c.dataset.evoRoot === id);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
    $('#invChips').addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-inv-evolve]') && !e.target.closest('.chip-remove')) { e.preventDefault(); e.target.click(); }
    });
    $('#shopDemoBtn').addEventListener('click', openShopDemo);
    $('#shopDemoHero').addEventListener('click', e => { if (e.target.closest('[data-shop-hero-pick]')) openHeroPicker(); });
    $('#shopDemoHero').addEventListener('change', e => {
      if (e.target.id === 'shopAllItemsToggle') {
        state.shopDemo.showAll = e.target.checked; state.shopDemo.page = 0; state.shopDemo.detailId = null;
        try { localStorage.setItem('carnival.shopAllItems.v1', state.shopDemo.showAll ? '1' : '0'); } catch (_) {}
        renderShopDemo();
        return;
      }
      if (e.target.id !== 'shopHideUnavailableToggle' || e.target.disabled) return;
      state.shopDemo.hideUnavailable = e.target.checked; state.shopDemo.page = 0; state.shopDemo.detailId = null;
      try { localStorage.setItem('carnival.shopHideUnavailable.v1', state.shopDemo.hideUnavailable ? '1' : '0'); } catch (_) {}
      renderShopDemo();
    });
    $('#shopDemoHero').addEventListener('click', e => {
      if (e.target.closest('#shopPrevPage') && state.shopDemo.page > 0) { state.shopDemo.page--; state.shopDemo.detailId = null; renderShopDemo(); }
      if (e.target.closest('#shopNextPage')) { state.shopDemo.page++; state.shopDemo.detailId = null; renderShopDemo(); }
    });
    $('#buildPane').addEventListener('click', e => {
      const goal = e.target.closest('[data-bp-goal]'); if (goal) { chooseBuildGoal(goal.dataset.bpGoal); return; }
      if (e.target.closest('[data-bp-hero-pick]')) { openHeroPicker(); return; }
      if (e.target.closest('[data-bp-add-manual]')) { openItemModal(); return; }
      const removeManualBtn = e.target.closest('[data-bp-remove-manual]');
      if (removeManualBtn) { const id = removeManualBtn.dataset.bpRemoveManual; removeManual(id); toast(`Ручная копия убрана: ${itemName(id)}`); return; }
      const target = e.target.closest('[data-bp-target],[data-bp-inspect]'); if (!target) return;
      state.shopDemo.focusId = target.dataset.bpTarget || target.dataset.bpInspect || null;
      state.shopDemo.focusSource = target.dataset.bpTarget ? 'target' : 'inventory';
      renderBuildPane();
    });
    $('#shopResetInv').addEventListener('click', resetShopSelection);
    $$('[data-close-shop]').forEach(el => el.addEventListener('click', closeShopDemo));
    $$('.sd-tab').forEach(btn => btn.addEventListener('click', () => { state.shopDemo.tab = btn.dataset.shopTab; state.shopDemo.detailId = null; renderShopDemo(); }));
    $('#shopDemoSearch').addEventListener('input', e => { state.shopDemo.q = e.target.value; state.shopDemo.detailId = null; state.shopDemo.page = 0; renderShopDemo(); });
    $('#shopDemoGrid').addEventListener('click', e => {
      const card = e.target.closest('[data-shop-item]'); if (!card) return;
      const id = card.dataset.shopItem; state.shopDemo.pickId = id; state.shopDemo.detailId = id;
      $$('#shopDemoGrid .sd-card.selected').forEach(el => el.classList.remove('selected'));
      card.classList.add('selected'); renderShopDemoDetail(id);
    });
    let draggingGoalId = null;
    $('#shopDemoGrid').addEventListener('contextmenu', e => {
      const card = e.target.closest('[data-shop-item]'); if (!card) return;
      e.preventDefault();
      const id = card.dataset.shopItem;
      if (card.dataset.shopAvailable === '1' && card.dataset.bootBlocked !== '1') toggleTarget(id);
    });
    $('#shopDemoGrid').addEventListener('dragstart', e => {
      const card = e.target.closest('[data-shop-item]');
      if (!card || card.dataset.shopAvailable !== '1' || card.dataset.bootBlocked === '1') { e.preventDefault(); return; }
      draggingGoalId = card.dataset.shopItem;
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', draggingGoalId); }
      // Сразу и без requestAnimationFrame: если браузер отменит drag до следующего
      // кадра, отложенный класс навсегда оставил бы карточку серой.
      card.classList.add('dragging');
    });
    $('#shopDemoGrid').addEventListener('dragend', e => {
      const card = e.target.closest('[data-shop-item]'); if (card) card.classList.remove('dragging');
      $$('.sd-quickbuy.drag-over,.bp-targets.drag-over').forEach(el => el.classList.remove('drag-over'));
      draggingGoalId = null;
    });
    window.addEventListener('blur', () => {
      draggingGoalId = null;
      $$('.sd-card.dragging,.sd-quickbuy.drag-over,.bp-targets.drag-over').forEach(el => el.classList.remove('dragging', 'drag-over'));
    });
    document.addEventListener('dragover', e => {
      if (!draggingGoalId) return;
      const zone = e.target.closest('.sd-quickbuy,.bp-targets'); if (!zone) return;
      e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      zone.classList.add('drag-over');
    });
    document.addEventListener('dragleave', e => {
      const zone = e.target.closest?.('.sd-quickbuy,.bp-targets'); if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('drag-over');
    });
    document.addEventListener('drop', e => {
      const zone = e.target.closest('.sd-quickbuy,.bp-targets'); if (!zone || !draggingGoalId) return;
      e.preventDefault(); zone.classList.remove('drag-over');
      const id = draggingGoalId || e.dataTransfer?.getData('text/plain'); draggingGoalId = null;
      if (!id || !I[id]) return;
      const hero = state.recipe.hero || '', pool = HERO_ITEM_POOLS[hero];
      if (!pool || ![...(pool.items || []), ...(pool.antiques || [])].includes(id)) return;
      if (!state.targetIds.includes(id)) toggleTarget(id);
      else { state.shopDemo.focusId = id; state.shopDemo.focusSource = 'target'; renderBuildPane(); }
    });
    $('#shopDemoDetail').addEventListener('click', e => {
      const info = e.target.closest('[data-wr-info]');
      if (info) { showWinrateInfo(info.dataset.wrInfo, info); return; }
      const part = e.target.closest('[data-recipe-item]');
      if (part) { state.shopDemo.focusId = part.dataset.recipeItem; state.shopDemo.focusSource = 'recipe'; renderBuildPane(); hideWinrateInfo(); }
    });
    document.addEventListener('click', e => {
      if (e.target.closest('[data-close-wr]')) { hideWinrateInfo(); return; }
      if (!e.target.closest('#winratePopover') && !e.target.closest('[data-wr-info]')) hideWinrateInfo();
    });
    $('#shopDemoTargets').addEventListener('click', e => {
      const remove = e.target.closest('[data-shop-untarget]');
      if (remove) { toggleTarget(remove.dataset.shopUntarget); return; }
      const show = e.target.closest('[data-shop-show-target]');
      if (show) { state.shopDemo.focusId = show.dataset.shopShowTarget; state.shopDemo.focusSource = 'target'; renderBuildPane(); }
    });
    $('#updateBtn').addEventListener('click', updateButtonClick);
    $('#shopUpdateBtn').addEventListener('click', updateButtonClick);
    $$('[data-update-later]').forEach(el => el.addEventListener('click', deferUpdatePrompt));
    $('#updateInstallNow')?.addEventListener('click', confirmUpdateInstall);
    $('#updateInstallLater')?.addEventListener('click', deferUpdatePrompt);
    $('#updateReadyModal')?.addEventListener('keydown', e => {
      if (e.key !== 'Tab' || !updatePromptOpen) return;
      const modal = $('#updateReadyModal');
      const list = [...modal.querySelectorAll('button:not([disabled])')];
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    $('#donateBtn').addEventListener('click', () => { renderDonation(); $('#supportModal').classList.remove('hidden'); });
    $('#shopDonateBtn').addEventListener('click', () => { renderDonation(); $('#supportModal').classList.remove('hidden'); });
    $$('[data-close-support]').forEach(el => el.addEventListener('click', () => $('#supportModal').classList.add('hidden')));
    $('#shopSettingsBtn').addEventListener('click', () => {
      const enabled = localStorage.getItem('carnival.telemetryConsent.v1') !== '0';
      $('#telemetryConsent').checked = enabled;
      const namesToggle = $('#treeNamesToggle'); if (namesToggle) namesToggle.checked = state.treeNames;
      $('#telemetryState').textContent = enabled ? 'Включено по умолчанию. Отправка пока не подключена.' : 'Выключено. Данные не отправляются.';
      $('#settingsVersion').textContent = ($('#shopVersionBadge').textContent || 'v3.1.9').trim();
      $('#settingsModal').classList.remove('hidden');
      startSettingsStats();
    });
    $$('[data-close-settings]').forEach(el => el.addEventListener('click', () => { $('#settingsModal').classList.add('hidden'); stopSettingsStats(); }));
    $('#treeNamesToggle')?.addEventListener('change', e => {
      state.treeNames = Boolean(e.target.checked);
      try { localStorage.setItem('carnival.treeNames.v1', state.treeNames ? '1' : '0'); } catch (_) {}
      renderBuildPane();
    });
    $('#telemetryConsent').addEventListener('change', e => {
      localStorage.setItem('carnival.telemetryConsent.v1', e.target.checked ? '1' : '0');
      $('#telemetryState').textContent = e.target.checked ? 'Сохранено: включено. Отправка пока не подключена.' : 'Сохранено: выключено. Данные не отправляются.';
    });
    $$('[data-close-wish]').forEach(el => el.addEventListener('click', () => $('#wishModal').classList.add('hidden')));
    $$('[data-close-hero]').forEach(el => el.addEventListener('click', closeHeroPicker));
    $('#heroSearch').addEventListener('input', renderHeroPicker);
    $('#heroResults').addEventListener('click', e => {
      const choice = e.target.closest('[data-pick-hero]'); if (!choice) return;
      setActiveHero(choice.dataset.pickHero || '');
      closeHeroPicker();
    });
    $('#inventoryHero').addEventListener('click', e => { if (e.target.closest('[data-hero-picker]')) openHeroPicker(); });
    $('#wishSearch').addEventListener('input', renderWishPicker);
    $('#wishResults').addEventListener('click', e => {
      const row = e.target.closest('[data-wish-id]'); if (!row) return;
      const id = row.dataset.wishId; if (state.wishlist.has(id)) state.wishlist.delete(id); else state.wishlist.add(id);
      saveWishlist(); renderWishPicker(); renderRecipes();
    });
    $('#addItemBtn').addEventListener('click', openItemModal);
    $('#clearInvBtn').addEventListener('click', () => clearInventory(false));
    $$('[data-close-modal]').forEach(el => el.addEventListener('click', closeItemModal));
    $('#itemSearch').addEventListener('input', e => { state.picks.itemSearch = e.target.value; renderItemPicker(); });
    $('#itemResults').addEventListener('click', e => { const row = e.target.closest('[data-add-id]'); if (row) { addManual(row.dataset.addId); renderItemPicker(); const inp = $('#itemSearch'); if (inp.value) inp.focus(); } });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#updateReadyModal').classList.contains('hidden')) { e.preventDefault(); deferUpdatePrompt(); return; }
      const wrPop = $('#winratePopover');
      if (wrPop && !wrPop.classList.contains('hidden')) hideWinrateInfo();
      else if (!$('#heroModal').classList.contains('hidden')) closeHeroPicker();
      else if (!$('#itemModal').classList.contains('hidden')) closeItemModal();
      else if (!$('#wishModal').classList.contains('hidden')) $('#wishModal').classList.add('hidden');
      else if (!$('#supportModal').classList.contains('hidden')) $('#supportModal').classList.add('hidden');
      else if (!$('#settingsModal').classList.contains('hidden')) { $('#settingsModal').classList.add('hidden'); stopSettingsStats(); }
      else if (!$('#itemModal').classList.contains('hidden')) closeItemModal();
      else if (state.shopDemo.open) closeShopDemo();
      else if (state.expandedRelic) { state.expandedRelic = null; renderRecipes(); }
    });
    $('#goldInput').addEventListener('input', e => { const v = e.target.value.replace(/[^\d]/g, ''); state.goldManual = v; if (v) localStorage.setItem(LS.gold, v); else localStorage.removeItem(LS.gold); renderRecipes(); });
    const syncAutoToggle = () => {
      const btn = $('#bpAutoToggle'); if (!btn) return;
      btn.setAttribute('aria-checked', state.monitoring ? 'true' : 'false');
      btn.title = `Автоопределение героя и инвентаря: ${state.monitoring ? 'включено' : 'выключено'}`;
    };
    syncAutoToggle();
    $('#bpAutoToggle').addEventListener('click', async () => {
      state.monitoring = !state.monitoring;
      localStorage.setItem(LS.auto, state.monitoring ? '1' : '0');
      const hiddenToggle = $('#autoToggle'); if (hiddenToggle) hiddenToggle.checked = state.monitoring;
      if (!state.monitoring) { state.autoCounts = {}; state.autoMeta = { source: '', ts: 0, hero: null, gold: null, message: '', affixes: {}, affixCount: 0 }; inventoryChanged(); }
      syncAutoToggle(); updateDetectorStatus();
      toast(state.monitoring ? 'Автоопределение включено' : 'Автоопределение выключено');
      if (window.pywebview?.api?.set_monitoring) { try { await window.pywebview.api.set_monitoring(state.monitoring); } catch {} }
    });
    $('#autoToggle').addEventListener('change', async e => {
      state.monitoring = e.target.checked; localStorage.setItem(LS.auto, state.monitoring ? '1' : '0');
      if (!state.monitoring) { state.autoCounts = {}; state.autoMeta = { source: '', ts: 0, hero: null, gold: null, message: '', affixes: {}, affixCount: 0 }; inventoryChanged(); }
      updateDetectorStatus();
      syncAutoToggle();
      if (window.pywebview?.api?.set_monitoring) { try { await window.pywebview.api.set_monitoring(state.monitoring); } catch {} }
    });
    $('#souvenirSearch').addEventListener('input', e => { state.souvenir.q = e.target.value; state.souvenir.limit = 80; renderSouvenirs(); });
    $('#souvenirHero').addEventListener('change', e => { state.souvenir.limit = 80; setActiveHero(e.target.value); });
    $$('#souvenirKind button').forEach(b => b.addEventListener('click', () => { state.souvenir.kind = b.dataset.kind; $$('#souvenirKind button').forEach(x => x.classList.toggle('active', x === b)); state.souvenir.limit = 80; renderSouvenirs(); }));
    $('#souvenirsMore').addEventListener('click', () => { state.souvenir.limit += 80; renderSouvenirs(); });
    const pickAdvisorSouvenir = id => {
      state.advisorId = state.advisorId === id ? '' : id;
      if (state.advisorId) localStorage.setItem(LS.advisor, state.advisorId); else localStorage.removeItem(LS.advisor);
      renderSouvenirs();
      if (state.advisorId) $('#souvenirAdvisor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $('#souvenirsList').addEventListener('click', e => { const card = e.target.closest('[data-pick-souvenir]'); if (card) pickAdvisorSouvenir(card.dataset.pickSouvenir); });
    $('#souvenirsList').addEventListener('keydown', e => { const card = e.target.closest('[data-pick-souvenir]'); if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickAdvisorSouvenir(card.dataset.pickSouvenir); } });
    $('#souvenirAdvisor')?.addEventListener('click', e => { if (e.target.closest('[data-clear-advisor]')) { state.advisorId = ''; localStorage.removeItem(LS.advisor); renderSouvenirs(); } });
    $('#charmSearch').addEventListener('input', e => { state.charm.q = e.target.value; state.charm.limit = 60; renderCharms(); });
    $('#charmHero').addEventListener('change', e => { state.charm.limit = 60; setActiveHero(e.target.value); });
    $$('#charmKind button').forEach(b => b.addEventListener('click', () => { state.charm.kind = b.dataset.kind; $$('#charmKind button').forEach(x => x.classList.toggle('active', x === b)); state.charm.limit = 60; renderCharms(); }));
    $('#charmsMore').addEventListener('click', () => { state.charm.limit += 60; renderCharms(); });
    window.addEventListener('resize', () => { if (updateStaged && !updateDownloadBusy && !updateInstallBusy) showUpdateReadyState(); if (state.expandedRelic) fitTrees(); if (state.shopDemo.open) renderShopDemo(); fitAppToViewport(); });
  }
  function init() {
    $('#goldInput').value = state.goldManual;
    const treeNamesToggle = $('#treeNamesToggle'); if (treeNamesToggle) treeNamesToggle.checked = state.treeNames;
    $('#autoToggle').checked = state.monitoring;
    const langSel = $('#languageSelect');
    if (langSel) {
      langSel.value = window.CARNIVAL_LANG || 'ru';
      langSel.addEventListener('change', e => {
        const next = e.target.value;
        if (!['ru', 'en', 'zh', 'ja', 'ko'].includes(next)) return;
        try { localStorage.setItem('carnival.lang.v1', next); } catch (_) {}
        location.reload();
      });
    }
    renderDonation();
    populateHeroSelects(); bindEvents();
    renderInventory(); renderRecipes(); renderSouvenirs(); renderCharms(); renderShopDemo(); updateDetectorStatus();
    const rememberedHero = localStorage.getItem(LS.lastHero); if (rememberedHero && state.recipe.hero === rememberedHero) applyDetectedHero(rememberedHero);
    const shell = document.querySelector('.app-shell');
    if (shell) new MutationObserver(scheduleAppFit).observe(shell, { childList: true, subtree: true });
    setTimeout(fitAppToViewport, 80);
    if (window.pywebview?.api) { initBridge(); setInterval(refreshShopStats, 5000); } else setTimeout(initBridge, 450);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
