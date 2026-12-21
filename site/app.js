(function () {
  'use strict';

  var DATA = window.__SHOP_DATA__;
  if (!DATA) return;

  var ASSET_VERSION = '20261221-1';
  var PAGE_SIZE = DATA.meta.pageSize || 20;
  var STORAGE_KEY = 'carnival.web.shop.v1';
  var CATS = [
    { id: 'basic', label: 'Основные' },
    { id: 'artifacts', label: 'Артефакты' },
    { id: 'relics', label: 'Реликвии' }
  ];
  var ICONS = {
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.7" cy="10.7" r="6.5"/><path d="m15.5 15.5 4.3 4.3"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 5 7 7-7 7"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg>',
    swap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10l-3-3M17 17H7l3 3"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 8a8 8 0 1 0 1 6M19 3v5h-5"/></svg>'
    ,star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.2 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.6l6.1-.9L12 3.2Z"/></svg>'
  };

  function $(id) { return document.getElementById(id); }
  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function normalize(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  }
  function shortText(value, limit) {
    var s = String(value || '').replace(/\s+/g, ' ').trim();
    if (s.length <= limit) return s;
    var cut = s.slice(0, limit);
    var stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    if (stop >= limit * 0.55) return cut.slice(0, stop + 1);
    var space = cut.lastIndexOf(' ');
    return cut.slice(0, space > 0 ? space : limit).replace(/[.,;:—–-]+$/, '') + '…';
  }
  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function saveJson(key, value) {
    try { window.localStorage.setItem(key, value); } catch (err) { /* приватный режим */ }
  }
  function readJson(key) {
    try { return window.localStorage.getItem(key); } catch (err) { return null; }
  }

  var els = {
    heroBtn: $('heroBtn'),
    shopTop: $('shopTop'),
    shopMain: $('shopMain'),
    shopLayout: $('shopLayout'),
    itemPanel: $('itemPanel'),
    favoritesPanel: $('favoritesPanel'),
    shopResults: $('shopResults'),
    search: $('shopSearch'),
    searchClear: $('searchClear'),
    scopeBar: $('scopeBar'),
    scopeMain: $('scopeMain'),
    scopeSub: $('scopeSub'),
    allToggle: $('allToggle'),
    normalView: $('normalView'),
    allView: $('allView'),
    allTabs: $('allTabs'),
    searchSummary: $('searchSummary'),
    allPagerTop: $('allPagerTop'),
    allGrid: $('allGrid'),
    allPagerBottom: $('allPagerBottom'),
    emptyState: $('emptyState'),
    emptyText: $('emptyText'),
    emptyClear: $('emptyClear'),
    overlayRoot: $('overlayRoot'),
    live: $('liveRegion'),
    siteHeader: document.querySelector('.site-header'),
    bottomNav: document.querySelector('.bottom-nav')
  };

  var state = {
    hero: '',
    query: '',
    allItems: false,
    category: 'artifacts',
    page: 1
  };
  var savedScroll = 0;
  var overlay = null; // только слой выбора героя: { query, opener }
  var detail = null; // встроенная карточка: { id, variant, history: [], returnScroll }
  var FAV_KEY = 'carnival.web.favorites.v1';
  var favorites = [];
  var announceTimer = 0;
  var lazyObserver = 'IntersectionObserver' in window ? createLazyObserver() : null;

  function createLazyObserver() {
    return new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var img = entry.target;
        if (img.dataset.src) {
          img.src = img.dataset.src;
          img.removeAttribute('data-src');
        }
        lazyObserver.unobserve(img);
      });
    }, { root: null, rootMargin: '80px 0px', threshold: 0.01 });
  }
  function lazyMedia(img, url) {
    if (lazyObserver) {
      img.dataset.src = url;
      img.loading = 'lazy';
      lazyObserver.observe(img);
    } else {
      img.src = url;
      img.loading = 'lazy';
    }
  }

  function itemAsset(item) {
    return 'assets/web/items/' + item.icon + '.webp?v=' + ASSET_VERSION;
  }
  function heroIconAsset(slug) {
    return 'assets/web/heroes/icons/' + slug + '.webp?v=' + ASSET_VERSION;
  }
  function heroPortraitAsset(slug) {
    return 'assets/web/heroes/portraits/' + slug + '.webp?v=' + ASSET_VERSION;
  }
  function resolveItem(id) {
    if (Object.prototype.hasOwnProperty.call(DATA.items, id)) return DATA.items[id];
    if (Object.prototype.hasOwnProperty.call(DATA.extras, id)) return DATA.extras[id];
    return null;
  }
  function isCatalogItem(id) {
    return Object.prototype.hasOwnProperty.call(DATA.items, id);
  }
  function itemType(item) {
    if (item.relic) return 'Реликвия';
    return item.variants && item.variants.length ? 'Составной предмет' : 'Предмет';
  }
  function itemMatches(id, q) {
    var item = resolveItem(id);
    if (!item) return false;
    if (!q) return true;
    return normalize(item.name).indexOf(q) !== -1 || (item.alt && normalize(item.alt).indexOf(q) !== -1);
  }
  function byCost(a, b) {
    var ia = resolveItem(a);
    var ib = resolveItem(b);
    var diff = (ib.cost || 0) - (ia.cost || 0);
    if (diff) return diff;
    var nameDiff = ia.name.toLowerCase().localeCompare(ib.name.toLowerCase(), 'en');
    return nameDiff || (a < b ? -1 : a > b ? 1 : 0);
  }
  function poolIds() {
    if (state.hero && DATA.heroes[state.hero]) return DATA.heroes[state.hero].pool;
    return DATA.shopItems.concat(DATA.shopRelics);
  }
  function poolSize() { return poolIds().length; }
  function hasQuery() { return normalize(state.query).length > 0; }
  function isWideLayout() {
    return window.matchMedia ? window.matchMedia('(min-width: 1000px)').matches : window.innerWidth >= 1000;
  }
  function scrollForPersist() {
    if (!isWideLayout() && detail && detail.returnScroll !== null && detail.returnScroll !== undefined) {
      return Math.max(0, Math.round(detail.returnScroll));
    }
    return Math.max(0, Math.round(window.scrollY));
  }
  function updateStickyMetrics() {
    var header = els.siteHeader && window.getComputedStyle(els.siteHeader).display !== 'none'
      ? els.siteHeader.getBoundingClientRect().height : 0;
    var topHeight = els.shopTop ? els.shopTop.getBoundingClientRect().height : 0;
    document.documentElement.style.setProperty('--shop-sticky-offset', Math.round(header + topHeight + 14) + 'px');
  }

  function loadState() {
    var saved = null;
    try {
      var raw = readJson(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (err) { saved = null; }
    if (!saved || typeof saved !== 'object') saved = {};
    var hasSaved = Object.keys(saved).length > 0;
    var hero = '';
    if (hasSaved && Object.prototype.hasOwnProperty.call(saved, 'hero')) {
      hero = typeof saved.hero === 'string' ? saved.hero : '';
    } else if (!hasSaved) {
      hero = readJson('carnival.recipeHero.v1') || readJson('carnival.lastHero.v1') || '';
    }
    if (!Object.prototype.hasOwnProperty.call(DATA.heroes, hero)) hero = '';
    state.hero = hero;
    state.query = typeof saved.query === 'string' ? saved.query.slice(0, 120) : '';
    state.allItems = !!saved.allItems;
    state.category = CATS.some(function (c) { return c.id === saved.category; }) ? saved.category : 'artifacts';
    state.page = Math.max(1, Math.min(9999, parseInt(saved.page, 10) || 1));
    savedScroll = Math.max(0, Number(saved.scrollY) || 0);
  }

  function persist(extra) {
    var data = {
      hero: state.hero,
      query: state.query,
      allItems: state.allItems,
      category: state.category,
      page: state.page,
      scrollY: scrollForPersist()
    };
    if (extra) {
      Object.keys(extra).forEach(function (key) { data[key] = extra[key]; });
    }
    saveJson(STORAGE_KEY, JSON.stringify(data));
    // Совместимость с настольными ключами выбранного героя.
    saveJson('carnival.recipeHero.v1', state.hero);
    saveJson('carnival.lastHero.v1', state.hero);
  }

  function isFavorite(id) { return favorites.indexOf(id) !== -1; }
  function loadFavorites() {
    favorites = [];
    try {
      var parsed = JSON.parse(readJson(FAV_KEY) || '[]');
      if (Array.isArray(parsed)) {
        parsed.forEach(function (id) {
          if (favorites.length < 6 && isCatalogItem(id) && !isFavorite(id)) favorites.push(id);
        });
      }
    } catch (err) { favorites = []; }
  }
  function saveFavorites() { saveJson(FAV_KEY, JSON.stringify(favorites)); }
  function syncStarButtons() {
    var stars = els.shopResults.querySelectorAll('.tile-star');
    Array.prototype.forEach.call(stars, function (star) {
      var id = star.dataset.favId;
      var item = resolveItem(id);
      var active = isFavorite(id);
      star.classList.toggle('is-fav', active);
      star.setAttribute('aria-pressed', active ? 'true' : 'false');
      star.setAttribute('aria-label', (active ? 'Убрать из избранного: ' : 'В избранное: ') + (item ? item.name : id));
      star.title = active ? 'Убрать из избранного' : 'В избранное';
    });
  }
  function updatePanelFavoriteButton() {
    if (!els.itemPanel || !detail) return;
    var btn = els.itemPanel.querySelector('.panel-fav');
    if (!btn) return;
    var active = isFavorite(detail.id);
    btn.classList.toggle('is-fav', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    var label = btn.querySelector('span');
    if (label) label.textContent = active ? 'Убрать из избранного' : 'Добавить в избранное';
    btn.title = active ? 'Убрать из избранного' : 'Добавить в избранное';
  }
  function renderFavoritesPanel() {
    var panel = els.favoritesPanel;
    if (!panel) return;
    var head = make('div', 'favorites-head');
    var title = make('span', 'favorites-title');
    var starIcon = document.createElement('span');
    starIcon.className = 'favorites-icon';
    starIcon.setAttribute('aria-hidden', 'true');
    starIcon.innerHTML = ICONS.star;
    title.append(starIcon.firstChild, document.createTextNode('Избранное'));
    head.append(title, make('b', 'favorites-count', favorites.length + ' / 6'));
    if (!favorites.length) {
      panel.classList.add('is-empty');
      panel.replaceChildren(head);
      return;
    }
    panel.classList.remove('is-empty');
    var list = make('div', 'favorites-list');
    favorites.forEach(function (id) {
      var item = resolveItem(id);
      if (!item) return;
      var chip = make('div', 'favorites-item');
      var open = make('button', 'fav-open');
      open.type = 'button';
      open.dataset.favOpen = id;
      open.title = item.name;
      open.setAttribute('aria-label', 'Открыть ' + item.name);
      var img = document.createElement('img');
      img.src = itemAsset(item); img.alt = ''; img.width = 44; img.height = 32; img.loading = 'lazy'; img.decoding = 'async';
      open.append(img, make('span', '', item.name));
      var remove = make('button', 'fav-remove', '×');
      remove.type = 'button';
      remove.dataset.favRemove = id;
      remove.setAttribute('aria-label', 'Убрать ' + item.name + ' из избранного');
      remove.title = 'Убрать из избранного';
      chip.append(open, remove);
      list.append(chip);
    });
    panel.replaceChildren(head, list);
  }
  function toggleFavorite(id) {
    if (!isCatalogItem(id)) return;
    var item = resolveItem(id);
    var idx = favorites.indexOf(id);
    if (idx !== -1) {
      favorites.splice(idx, 1);
      announce('Убрано из избранного: ' + item.name + '.');
    } else {
      if (favorites.length >= 6) {
        announce('В избранном можно хранить не больше 6 предметов.');
        return;
      }
      favorites.push(id);
      announce('В избранном: ' + item.name + '.');
    }
    saveFavorites();
    syncStarButtons();
    renderFavoritesPanel();
    updatePanelFavoriteButton();
  }

  function announce(message) {
    window.clearTimeout(announceTimer);
    els.live.textContent = '';
    announceTimer = window.setTimeout(function () { els.live.textContent = message; }, 30);
  }

  function syncSearchInput() {
    if (els.search.value !== state.query) els.search.value = state.query;
    els.searchClear.hidden = state.query.length === 0;
  }

  function renderHeroButton() {
    var btn = els.heroBtn;
    btn.replaceChildren();
    if (state.hero && DATA.heroes[state.hero]) {
      var info = DATA.heroes[state.hero];
      btn.classList.remove('is-empty');
      btn.setAttribute('aria-label', 'Сменить героя. Сейчас выбрана ' + state.hero);
      var img = document.createElement('img');
      img.src = heroPortraitAsset(info.slug);
      img.alt = '';
      img.width = 160;
      img.height = 96;
      img.decoding = 'async';
      var copy = make('span', 'hero-copy');
      copy.append(make('small', '', 'Сменить'), make('b', '', state.hero));
      var icon = document.createElement('span');
      icon.innerHTML = ICONS.swap;
      btn.append(img, copy, icon.firstChild);
    } else {
      btn.classList.add('is-empty');
      btn.setAttribute('aria-label', 'Выбрать героя');
      var empty = make('span', 'hero-empty', '?');
      empty.setAttribute('aria-hidden', 'true');
      var copyEmpty = make('span', 'hero-copy');
      copyEmpty.append(make('small', '', 'Герой не выбран'), make('b', '', 'Выбрать'));
      var chevron = document.createElement('span');
      chevron.innerHTML = ICONS.right;
      btn.append(empty, copyEmpty, chevron.firstChild);
    }
  }

  function renderControls() {
    syncSearchInput();
    var placeholder;
    if (state.allItems) placeholder = 'Поиск по всем ' + DATA.meta.items + ' предметам';
    else if (state.hero) placeholder = 'Поиск по пулу ' + state.hero;
    else placeholder = 'Поиск по витрине · ' + DATA.meta.shop;
    els.search.placeholder = placeholder;

    els.scopeBar.classList.toggle('is-all', state.allItems);
    els.allToggle.setAttribute('aria-checked', state.allItems ? 'true' : 'false');
    if (state.allItems) {
      els.scopeMain.textContent = 'Все предметы · ' + DATA.meta.items;
      els.scopeSub.textContent = state.hero
        ? 'пул ' + state.hero + ' — ' + poolSize() + ' из ' + DATA.meta.items
        : 'каталог Dota 2 целиком';
    } else if (state.hero) {
      els.scopeMain.textContent = 'Доступно герою ' + poolSize();
      els.scopeSub.textContent = 'серых ' + (DATA.meta.shop - poolSize()) + ' · всего ' + DATA.meta.items + ' в каталоге';
    } else {
      els.scopeMain.textContent = 'В витрине ' + DATA.meta.shop;
      els.scopeSub.textContent = 'серых нет · всего ' + DATA.meta.items + ' в каталоге';
    }
  }

  function makeTile(id, eager) {
    var item = resolveItem(id);
    var btn = make('button', 'tile' + (item.relic ? ' relic' : ''));
    btn.type = 'button';
    btn.dataset.itemId = id;
    btn.title = item.name;
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', item.name + (item.relic ? ' — реликвия' : '') + '. Открыть карточку с составом');
    var img = document.createElement('img');
    img.alt = '';
    img.width = 88;
    img.height = 64;
    img.decoding = 'async';
    if (eager) img.src = itemAsset(item);
    else lazyMedia(img, itemAsset(item));
    btn.append(img);
    var wrap = make('div', 'tile-wrap');
    var star = make('button', 'tile-star');
    star.type = 'button';
    star.dataset.favId = id;
    star.innerHTML = ICONS.star;
    wrap.append(btn, star);
    return wrap;
  }

  function makeGrid(ids) {
    var grid = make('div', 'grid');
    ids.forEach(function (id, index) { grid.append(makeTile(id, index < 4)); });
    return grid;
  }

  function sectionHead(title, count, relic) {
    var head = make('div', 'section-head' + (relic ? ' relics' : ''));
    head.append(make('h2', '', title), make('span', 'rule'), make('span', 'count', String(count)));
    return head;
  }

  function showEmpty(where, query) {
    els.emptyState.hidden = false;
    els.emptyClear.hidden = !query;
    if (query) {
      els.emptyText.textContent = 'По запросу «' + state.query.trim() + '» ' + where + ' ничего нет. Измени запрос или очисти поиск.';
    } else {
      els.emptyText.textContent = 'В витрине пока нет подходящих предметов.';
    }
  }

  function renderNormal() {
    els.allView.hidden = true;
    els.emptyState.hidden = true;
    els.normalView.hidden = false;
    var q = normalize(state.query);
    var ids = poolIds().filter(function (id) { return itemMatches(id, q); });
    var items = ids.filter(function (id) { return !DATA.items[id].relic; }).sort(byCost);
    var relics = ids.filter(function (id) { return DATA.items[id].relic; }).sort(byCost);
    if (!items.length && !relics.length) {
      els.normalView.replaceChildren();
      els.normalView.hidden = true;
      showEmpty(state.hero ? 'в пуле героя ' + state.hero : 'в каталоге витрины', !!q);
      return;
    }
    var frag = document.createDocumentFragment();
    if (items.length) {
      var firstGrid = makeGrid(items);
      frag.append(sectionHead('Предметы', items.length, false), firstGrid);
    }
    if (relics.length) {
      var relicGrid = makeGrid(relics);
      Array.prototype.forEach.call(relicGrid.children, function (tile, index) {
        var img = tile.querySelector('img');
        if (index < 4 && img.getAttribute('src')) {
          var url = img.getAttribute('src');
          img.removeAttribute('src');
          lazyMedia(img, url);
        }
      });
      frag.append(sectionHead('Реликвии', relics.length, true), relicGrid);
    }
    els.normalView.replaceChildren(frag);
  }

  function renderTabs() {
    els.allTabs.replaceChildren();
    CATS.forEach(function (cat) {
      var active = state.category === cat.id;
      var btn = make('button', 'cat-tab');
      btn.type = 'button';
      btn.id = 'catTab-' + cat.id;
      btn.dataset.category = cat.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'allGrid');
      btn.tabIndex = active ? 0 : -1;
      btn.append(make('span', '', cat.label), make('b', '', String(DATA.categories[cat.id].length)));
      els.allTabs.append(btn);
    });
  }

  function makePager(page, pages, count, total, bottom) {
    var wrap = make('div', 'pager' + (bottom ? ' is-bottom' : ''));
    var prev = make('button', 'pager-btn prev');
    prev.type = 'button';
    prev.dataset.pageDelta = '-1';
    prev.setAttribute('aria-label', 'Предыдущая страница');
    prev.disabled = page <= 1;
    prev.innerHTML = ICONS.left;
    var info = make('div', 'pager-info');
    var from = count ? (page - 1) * PAGE_SIZE + 1 : 0;
    var to = count ? from + count - 1 : 0;
    info.append(make('span', '', 'Страница ' + page + ' из ' + pages), make('span', 'pager-sep', '·'), make('small', '', from + '–' + to + ' из ' + total));
    var next = make('button', 'pager-btn next');
    next.type = 'button';
    next.dataset.pageDelta = '1';
    next.setAttribute('aria-label', 'Следующая страница');
    next.disabled = page >= pages;
    next.innerHTML = ICONS.right;
    wrap.append(prev, info, next);
    return wrap;
  }

  function allResults(q) {
    if (q) return DATA.allIds.filter(function (id) { return itemMatches(id, q); });
    return DATA.categories[state.category] || [];
  }

  function renderAllMode() {
    els.normalView.hidden = true;
    els.allView.hidden = false;
    els.emptyState.hidden = true;
    var q = normalize(state.query);
    var searching = !!q;
    var ids = allResults(q);
    var total = ids.length;
    var pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    state.page = clamp(state.page, 1, pages);

    renderTabs();
    els.allTabs.hidden = searching;
    els.allGrid.setAttribute('role', 'tabpanel');
    els.allGrid.setAttribute('aria-labelledby', 'catTab-' + state.category);

    if (searching) {
      els.searchSummary.hidden = false;
      els.searchSummary.replaceChildren(document.createTextNode('Поиск по всему каталогу: найдено '), make('b', '', String(total)));
    } else {
      els.searchSummary.hidden = true;
      els.searchSummary.replaceChildren();
    }

    if (!total) {
      els.allPagerTop.replaceChildren();
      els.allPagerBottom.replaceChildren();
      els.allGrid.replaceChildren();
      showEmpty('в каталоге Dota 2', searching);
      return;
    }

    var start = (state.page - 1) * PAGE_SIZE;
    var pageIds = ids.slice(start, start + PAGE_SIZE);
    els.allPagerTop.replaceChildren(makePager(state.page, pages, pageIds.length, total, false));
    els.allPagerBottom.replaceChildren(makePager(state.page, pages, pageIds.length, total, true));
    els.allGrid.replaceChildren();
    pageIds.forEach(function (id, index) { els.allGrid.append(makeTile(id, index < 4)); });
  }

  function renderAll(options) {
    var opts = options || {};
    if (opts.syncSearch !== false) syncSearchInput();
    renderHeroButton();
    renderControls();
    if (state.allItems) renderAllMode();
    else renderNormal();
    updateSelectedTile();
    if (opts.save !== false) persist();
  }

  function scrollResultsToTop() {
    var sticky = els.shopTop ? els.shopTop.getBoundingClientRect().height : 0;
    var rect = els.shopResults.getBoundingClientRect();
    var target = Math.max(0, window.scrollY + rect.top - sticky - 10);
    window.scrollTo({ top: target, behavior: 'auto' });
  }

  function setQuery(value, opts) {
    var options = opts || {};
    state.query = value;
    state.page = 1;
    if (options.sync !== false) syncSearchInput();
    renderControls();
    if (state.allItems) renderAllMode();
    else renderNormal();
    updateSelectedTile();
    if (options.scroll !== false) scrollResultsToTop();
    persist();
  }

  function clearSearch(opts) {
    var options = opts || {};
    state.query = '';
    state.page = 1;
    syncSearchInput();
    renderControls();
    if (state.allItems) renderAllMode();
    else renderNormal();
    updateSelectedTile();
    if (options.focus !== false) {
      try { els.search.focus({ preventScroll: true }); } catch (err) { els.search.focus(); }
    }
    if (options.scroll !== false) scrollResultsToTop();
    persist();
  }

  function setAllMode(value) {
    state.allItems = !!value;
    state.query = '';
    state.page = 1;
    renderAll({ syncSearch: true });
    scrollResultsToTop();
    persist();
  }

  /* Слои и фокус */
  function focusableIn(root) {
    var nodes = root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    return Array.prototype.filter.call(nodes, function (node) {
      return node.getClientRects().length > 0 && !node.hidden && node.getAttribute('aria-hidden') !== 'true';
    });
  }
  function setBackgroundInert(inert) {
    [els.siteHeader, els.shopTop, els.shopMain].forEach(function (node) {
      if (!node) return;
      if (inert) {
        node.inert = true;
        node.setAttribute('aria-hidden', 'true');
      } else {
        node.inert = false;
        node.removeAttribute('aria-hidden');
      }
    });
  }
  function lockScroll() {
    document.documentElement.classList.add('overlay-open');
  }
  function unlockScroll() {
    document.documentElement.classList.remove('overlay-open');
  }
  function clearOverlayDom() {
    els.overlayRoot.replaceChildren();
  }
  function removeSelectedTile() {
    var selected = els.shopResults.querySelectorAll('.tile.is-selected');
    Array.prototype.forEach.call(selected, function (tile) { tile.classList.remove('is-selected'); });
  }
  function updateSelectedTile() {
    removeSelectedTile();
    syncStarButtons();
    var activeId = detail ? detail.id : null;
    var tiles = els.shopResults.querySelectorAll('.tile');
    Array.prototype.forEach.call(tiles, function (tile) {
      var active = tile.dataset.itemId === activeId;
      tile.classList.toggle('is-selected', active);
      tile.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function closeOverlay(options) {
    var opts = options || {};
    if (!overlay) return;
    var closing = overlay;
    overlay = null;
    clearOverlayDom();
    unlockScroll();
    setBackgroundInert(false);
    if (opts.restoreFocus !== false) {
      var target = closing.opener && closing.opener.isConnected ? closing.opener : null;
      if (!target) target = els.heroBtn;
      if (target && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
      }
    }
  }

  function openHeroPicker() {
    if (overlay) return;
    overlay = { type: 'hero', query: '', opener: els.heroBtn };
    clearOverlayDom();
    lockScroll();
    setBackgroundInert(true);

    var layer = make('div', 'overlay-layer is-hero');
    var scrim = make('div', 'scrim');
    scrim.dataset.action = 'close-overlay';
    var panel = make('section', 'hero-picker');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'heroPickerTitle');
    panel.tabIndex = -1;

    var top = make('header', 'hero-picker-top');
    var back = make('button', 'back-btn');
    back.type = 'button';
    back.dataset.action = 'close-overlay';
    back.setAttribute('aria-label', 'Назад, закрыть выбор героя');
    back.innerHTML = ICONS.left;
    var title = make('div', 'hero-picker-title');
    title.append(make('small', '', 'Герой'), make('h2', '', 'Кого собираем?'));
    title.querySelector('h2').id = 'heroPickerTitle';
    top.append(back, title, make('span', 'hero-picker-count', DATA.meta.heroes + ' герой'));

    var body = make('div', 'hero-picker-body');
    body.append(make('p', 'hero-hint', 'Герой выбирается вручную: Dota 2 не определяет его в браузере.'));

    var searchLabel = make('label', 'search hero-search');
    searchLabel.htmlFor = 'heroSearch';
    var searchIcon = document.createElement('span');
    searchIcon.innerHTML = ICONS.search;
    var searchInput = document.createElement('input');
    searchInput.id = 'heroSearch';
    searchInput.type = 'search';
    searchInput.placeholder = 'Найти героя';
    searchInput.autocomplete = 'off';
    searchInput.autocapitalize = 'off';
    searchInput.spellcheck = false;
    searchInput.setAttribute('aria-label', 'Найти героя');
    searchInput.value = '';
    var searchClear = make('button', 'search-clear');
    searchClear.type = 'button';
    searchClear.id = 'heroSearchClear';
    searchClear.dataset.action = 'hero-search-clear';
    searchClear.setAttribute('aria-label', 'Очистить поиск героя');
    searchClear.hidden = true;
    searchClear.innerHTML = ICONS.close;
    searchLabel.append(searchIcon.firstChild, searchInput, searchClear);
    body.append(searchLabel);

    var noHero = make('button', 'nohero');
    noHero.type = 'button';
    noHero.dataset.action = 'pick-hero';
    noHero.dataset.hero = '';
    var noHeroIcon = make('span', 'nohero-icon', '∅');
    noHeroIcon.setAttribute('aria-hidden', 'true');
    var noHeroText = make('span', 'txt');
    noHeroText.append(make('b', '', 'Без героя'), make('small', '', 'Весь каталог витрины · ' + DATA.meta.shop + ' позиции'));
    var tick = make('span', 'tick', '✓');
    tick.setAttribute('aria-hidden', 'true');
    noHero.append(noHeroIcon, noHeroText, tick);
    noHero.setAttribute('aria-pressed', state.hero === '' ? 'true' : 'false');
    tick.hidden = state.hero !== '';
    body.append(noHero);

    var grid = make('div', 'hero-grid');
    grid.id = 'heroGrid';
    body.append(grid);
    panel.append(top, body);
    layer.append(scrim, panel);
    els.overlayRoot.append(layer);
    renderHeroOptions();
    window.requestAnimationFrame(function () {
      if (overlay && overlay.type === 'hero') {
        try { searchInput.focus({ preventScroll: true }); } catch (err) { searchInput.focus(); }
      }
    });
  }

  function renderHeroOptions() {
    if (!overlay || overlay.type !== 'hero') return;
    var grid = $('heroGrid');
    if (!grid) return;
    var q = normalize(overlay.query);
    var names = DATA.heroOrder.filter(function (name) { return !q || normalize(name).indexOf(q) !== -1; });
    var frag = document.createDocumentFragment();
    if (!names.length) {
      var msg = make('div', 'hero-empty-msg');
      msg.append(make('b', '', 'Герой не найден'), make('span', '', 'Попробуй другое имя или выбери «Без героя».'));
      frag.append(msg);
    } else {
      names.forEach(function (name, index) {
        var info = DATA.heroes[name];
        var btn = make('button', 'hero-pick');
        btn.type = 'button';
        btn.dataset.action = 'pick-hero';
        btn.dataset.hero = name;
        btn.title = name;
        btn.setAttribute('aria-label', name);
        btn.setAttribute('aria-pressed', state.hero === name ? 'true' : 'false');
        var img = document.createElement('img');
        img.alt = '';
        img.width = 32;
        img.height = 32;
        img.decoding = 'async';
        if (index < 6) img.src = heroIconAsset(info.slug);
        else lazyMedia(img, heroIconAsset(info.slug));
        btn.append(img);
        frag.append(btn);
      });
    }
    grid.replaceChildren(frag);
  }

  function selectHero(hero) {
    if (hero !== '' && !Object.prototype.hasOwnProperty.call(DATA.heroes, hero)) return;
    var previous = state.hero;
    state.hero = hero;
    if (!state.allItems) {
      state.query = '';
      state.page = 1;
    }
    closeOverlay({ restoreFocus: false });
    renderAll({ syncSearch: true });
    if (!state.allItems) scrollResultsToTop();
    persist();
    try { els.heroBtn.focus({ preventScroll: true }); } catch (err) { els.heroBtn.focus(); }
    if (hero) announce('Выбран герой ' + hero + '. Доступно ' + poolSize() + ' позиций.');
    else announce('Выбран режим без героя. В витрине ' + DATA.meta.shop + ' позиций.');
    if (previous === hero) announce('Герой ' + (hero || 'не выбран') + '.');
  }

  /* Дерево рецепта: корень → первый доступный вариант → рекурсивно до базы. */
  function buildRecipeTree(id, variantIndex, path, isRoot) {
    var item = resolveItem(id);
    if (!item) return null;
    var node = make('div', 'tree-node');
    var self = make('div', 'tree-self' + (item.relic ? ' relic' : '') + (isRoot ? ' is-root' : ''));
    self.title = item.name;
    self.setAttribute('role', 'img');
    self.setAttribute('aria-label', item.name);
    var img = document.createElement('img');
    img.src = itemAsset(item);
    img.alt = '';
    img.width = 44;
    img.height = 32;
    img.decoding = 'async';
    self.append(img);
    node.append(self);
    var nextPath = path.concat(id);
    var variants = item.variants || [];
    if (variants.length && path.length < 9) {
      var chosen = isRoot ? clamp(variantIndex, 0, variants.length - 1) : 0;
      var option = variants[chosen] || [];
      var children = make('div', 'tree-children');
      var seen = Object.create(null);
      option.forEach(function (dep) {
        if (seen[dep] || nextPath.indexOf(dep) !== -1) return;
        seen[dep] = true;
        var child = buildRecipeTree(dep, 0, nextPath, false);
        if (!child) return;
        var branch = make('div', 'tree-branch');
        branch.append(child);
        children.append(branch);
      });
      if (children.children.length) node.append(children);
    }
    return node;
  }

  function appendTreeSection(frag, item) {
    var section = make('section', 'card-section tree-section');
    var head = make('div', 'block-head');
    head.append(make('h3', '', 'Дерево сборки'));
    section.append(head);
    if (!item.variants || !item.variants.length) {
      section.append(make('p', 'tree-empty', 'Базовый предмет.'));
    } else {
      var scroll = make('div', 'tree-scroll');
      var tree = make('div', 'tree');
      tree.append(buildRecipeTree(detail.id, detail.variant, [], true));
      scroll.append(tree);
      section.append(scroll);
    }
    frag.append(section);
  }

  /* Если схема шире панели (например, 8 листьев Prince's Knife), плавно уменьшаем только её. */
  function fitTreeToPanel() {
    if (isCompactMobile() || !els.itemPanel) return;
    var scroller = els.itemPanel.querySelector('.tree-scroll');
    var tree = scroller && scroller.querySelector('.tree');
    if (!scroller || !tree) return;
    tree.style.transform = '';
    tree.style.transformOrigin = '';
    tree.style.zoom = '';
    scroller.style.height = '';
    var available = scroller.clientWidth;
    var natural = tree.getBoundingClientRect().width;
    if (available > 0 && natural > available + 0.5) {
      var scale = Math.max(0.78, available / natural);
      tree.style.zoom = scale.toFixed(4);
    }
  }

  function isCompactMobile() {
    return window.matchMedia ? window.matchMedia('(max-width: 759px)').matches : window.innerWidth <= 759;
  }

  /* Мобильная мини-сборка: только родитель и его прямые компоненты. */
  function appendMobileAssembly(frag, item) {
    var section = make('section', 'card-section mini-assembly');
    var head = make('div', 'block-head');
    head.append(make('h3', '', 'Сборка'));
    section.append(head);
    var scheme = make('div', 'mini-scheme');
    var root = make('div', 'mini-node mini-root');
    root.title = item.name;
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', item.name);
    var rootImg = document.createElement('img');
    rootImg.src = itemAsset(item);
    rootImg.alt = '';
    rootImg.width = 88;
    rootImg.height = 64;
    rootImg.decoding = 'async';
    root.append(rootImg);
    scheme.append(root);
    var variants = item.variants || [];
    if (variants.length) {
      var chosen = clamp(detail.variant, 0, variants.length - 1);
      var option = variants[chosen] || [];
      var order = [];
      var counts = Object.create(null);
      option.forEach(function (dep) {
        if (!counts[dep]) { counts[dep] = 0; order.push(dep); }
        counts[dep] += 1;
      });
      if (order.length) {
        scheme.append(make('div', 'mini-link'));
        var children = make('div', 'mini-children');
        order.forEach(function (dep) {
          var depItem = resolveItem(dep);
          var qty = counts[dep];
          var craftable = !!(depItem && depItem.variants && depItem.variants.length);
          var clickable = !!(depItem && isCatalogItem(dep));
          var node = make(clickable ? 'button' : 'div', 'mini-node mini-child' + (craftable ? ' is-craftable' : '') + (depItem && depItem.relic ? ' relic' : ''));
          var label = (depItem ? depItem.name : dep.replace(/^item_/, '').replace(/_/g, ' ')) + (qty > 1 ? ' ×' + qty : '');
          node.title = label;
          node.setAttribute('aria-label', label + (clickable && craftable ? '. Открыть сборку' : ''));
          if (clickable) {
            node.type = 'button';
            node.dataset.action = 'open-ingredient';
            node.dataset.depId = dep;
          }
          if (depItem) {
            var depImg = document.createElement('img');
            depImg.src = itemAsset(depItem);
            depImg.alt = '';
            depImg.width = 88;
            depImg.height = 64;
            depImg.decoding = 'async';
            node.append(depImg);
          }
          if (qty > 1) node.append(make('span', 'mini-qty', '×' + qty));
          children.append(node);
        });
        scheme.append(children);
      }
    }
    section.append(scheme);
    frag.append(section);
  }

  /* Встроенная карточка предмета и стек состава — без overlay и фиксированных окон. */
  function renderItemPanel() {
    var panel = els.itemPanel;
    if (!panel) return;
    if (!detail) {
      panel.classList.remove('is-active');
      panel.classList.add('is-empty');
      panel.setAttribute('aria-label', 'Карточка предмета');
      panel.innerHTML =
        '<div class="panel-empty">' +
        '<span class="panel-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 7 4.5v9L12 21l-7-4.5v-9L12 3Z"/><path d="m5 7.5 7 4.5 7-4.5M12 12v9"/></svg></span>' +
        '<div><b>Выберите предмет</b><p>Характеристики, состав и описание — здесь.</p></div>' +
        '</div>';
      return;
    }
    panel.classList.add('is-active');
    panel.classList.remove('is-empty');
    var item = resolveItem(detail.id);
    var type = itemType(item);
    panel.setAttribute('aria-label', 'Карточка предмета: ' + item.name);

    var head = make('header', 'item-panel-head');
    var icon = document.createElement('img');
    icon.className = 'panel-icon' + (item.relic ? ' relic' : '');
    icon.src = itemAsset(item);
    icon.alt = '';
    icon.width = 88;
    icon.height = 64;
    icon.decoding = 'async';
    var titleBox = make('div', 'panel-title');
    var typeEl = make('span', 'panel-type' + (!item.relic && item.variants && item.variants.length ? ' artifact' : ''), type);
    typeEl.id = 'itemType';
    var h2 = make('h2', '', item.name);
    h2.id = 'itemTitle';
    h2.title = item.name;
    titleBox.append(typeEl, h2);

    var back = make('button', 'panel-back', '← Назад');
    back.type = 'button';
    back.dataset.action = 'item-back';
    var prev = detail.history.length ? detail.history[detail.history.length - 1] : null;
    back.disabled = !prev;
    back.setAttribute('aria-label', prev ? 'Назад к «' + resolveItem(prev.id).name + '»' : 'Назад — истории пока нет');
    back.title = prev ? 'Вернуться к «' + resolveItem(prev.id).name + '»' : 'Предыдущего предмета пока нет';
    var close = make('button', 'panel-close', '×');
    close.type = 'button';
    close.dataset.action = 'detail-close';
    close.setAttribute('aria-label', 'Снять выбор и закрыть карточку');
    close.title = 'Снять выбор';
    head.append(icon, titleBox, back, close);

    var frag = document.createDocumentFragment();
    var favBtn = make('button', 'panel-fav' + (isFavorite(detail.id) ? ' is-fav' : ''));
    favBtn.type = 'button';
    favBtn.dataset.action = 'toggle-favorite';
    favBtn.setAttribute('aria-pressed', isFavorite(detail.id) ? 'true' : 'false');
    favBtn.title = isFavorite(detail.id) ? 'Убрать из избранного' : 'Добавить в избранное';
    favBtn.innerHTML = ICONS.star + '<span>' + (isFavorite(detail.id) ? 'Убрать из избранного' : 'Добавить в избранное') + '</span>';
    frag.append(favBtn);
    if (isCompactMobile()) {
      appendMobileAssembly(frag, item);
      var mobileBody = make('div', 'item-panel-body mobile-compact');
      mobileBody.replaceChildren(frag);
      panel.replaceChildren(head, mobileBody);
      return;
    }
    if (item.stats && item.stats.length) {
      var statsSection = make('section', 'card-section');
      var statsHead = make('div', 'block-head');
      statsHead.append(make('h3', '', 'Характеристики'));
      var statsGrid = make('div', 'stats-grid');
      item.stats.forEach(function (pair) {
        var stat = make('div', 'stat');
        stat.append(make('span', '', pair[0]), make('b', '', pair[1]));
        statsGrid.append(stat);
      });
      statsSection.append(statsHead, statsGrid);
      frag.append(statsSection);
    }

    var recipeSection = make('section', 'card-section');
    var recipeHead = make('div', 'block-head');
    recipeHead.append(make('h3', '', 'Состав'));
    var variants = item.variants || [];
    if (variants.length > 1) {
      var variantBtn = make('button', 'variant-btn');
      variantBtn.type = 'button';
      variantBtn.dataset.action = 'variant-next';
      variantBtn.setAttribute('aria-label', 'Показать следующий вариант состава');
      variantBtn.innerHTML = 'вариант <span></span> из ' + variants.length;
      variantBtn.querySelector('span').textContent = String(detail.variant + 1);
      recipeHead.append(variantBtn);
    } else {
    
    }
    recipeSection.append(recipeHead);
    if (!variants.length) {
      recipeSection.append(make('p', 'no-recipe', 'Базовый предмет.'));
    } else {
      detail.variant = clamp(detail.variant, 0, variants.length - 1);
      var option = variants[detail.variant];
      var order = [];
      var counts = Object.create(null);
      option.forEach(function (dep) {
        if (!counts[dep]) { counts[dep] = 0; order.push(dep); }
        counts[dep] += 1;
      });
      var ingGrid = make('div', 'ing-grid');
      order.forEach(function (dep) {
        var depItem = resolveItem(dep);
        var qty = counts[dep];
        var clickable = !!depItem && isCatalogItem(dep);
        var node = make(clickable ? 'button' : 'div', 'ing' + (depItem && depItem.relic ? ' relic' : '') + (clickable ? '' : ' is-static'));
        if (clickable) {
          node.type = 'button';
          node.dataset.action = 'open-ingredient';
          node.dataset.depId = dep;
          node.setAttribute('aria-label', (depItem ? depItem.name : dep) + (qty > 1 ? ' ×' + qty : '') + '. Открыть состав');
        } else {
          node.setAttribute('aria-label', (depItem ? depItem.name : dep) + (qty > 1 ? ' ×' + qty : ''));
        }
        if (depItem) {
          var depImg = document.createElement('img');
          depImg.src = itemAsset(depItem);
          depImg.alt = '';
          depImg.width = 88;
          depImg.height = 64;
          depImg.decoding = 'async';
          node.append(depImg);
        }
        node.append(make('b', '', depItem ? depItem.name : dep.replace(/^item_/, '').replace(/_/g, ' ')));
        if (qty > 1) node.append(make('span', 'qty', '×' + qty));
        ingGrid.append(node);
      });
      recipeSection.append(ingGrid);
      if (variants.length > 1) {
        recipeSection.append(make('p', 'alt-note', 'Другой вариант — по нажатию на счётчик.'));
      }
    }
    frag.append(recipeSection);
    appendTreeSection(frag, item);

    if (item.desc) {
      var descSection = make('section', 'card-section');
      var descHead = make('div', 'block-head');
      descHead.append(make('h3', '', 'Описание'));
      descSection.append(descHead, make('p', 'description', shortText(item.desc, 190)));
      frag.append(descSection);
    } else if ((!item.stats || !item.stats.length) && !variants.length) {
      var noteSection = make('section', 'card-section');
      noteSection.append(make('p', 'panel-note', 'Дополнительное описание для этого предмета не указано.'));
      frag.append(noteSection);
    }

    var body = make('div', 'item-panel-body');
    body.replaceChildren(frag);
    panel.replaceChildren(head, body);
    fitTreeToPanel();
  }

  function scrollPanelIntoView() {
    if (isWideLayout() || !detail || !els.itemPanel) return;
    var rect = els.itemPanel.getBoundingClientRect();
    var topOffset = 8;
    if (els.shopTop && window.getComputedStyle(els.shopTop).position === 'sticky') {
      topOffset = Math.max(topOffset, els.shopTop.getBoundingClientRect().bottom + 8);
    }
    var target = Math.max(0, window.scrollY + rect.top - topOffset);
    window.scrollTo({ top: target, behavior: 'auto' });
    var title = document.getElementById('itemTitle');
    if (title) {
      title.setAttribute('tabindex', '-1');
      try { title.focus({ preventScroll: true }); } catch (err) { title.focus(); }
    }
  }

  function openItem(id) {
    if (!isCatalogItem(id) || overlay) return;
    var wide = isWideLayout();
    detail = { id: id, variant: 0, history: [], returnScroll: wide ? null : window.scrollY, openerId: id };
    renderItemPanel();
    updateSelectedTile();
    var body = els.itemPanel.querySelector('.item-panel-body');
    if (body) body.scrollTop = 0;
    if (!wide) window.requestAnimationFrame(scrollPanelIntoView);
    announce(resolveItem(id).name + ' выбран. Подробности открыты во встроенной панели.');
  }

  function closeDetail(options) {
    var opts = options || {};
    if (!detail) return;
    var returnScroll = detail.returnScroll;
    var openerId = detail.openerId;
    var wide = isWideLayout();
    detail = null;
    renderItemPanel();
    updateSelectedTile();
    if (!wide && opts.restoreScroll !== false && returnScroll !== null && returnScroll !== undefined) {
      window.scrollTo({ top: returnScroll, behavior: 'auto' });
    }
    if (opts.focus !== false) {
      var target = openerId ? els.shopResults.querySelector('.tile[data-item-id="' + openerId + '"]') : null;
      if (target && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
      }
    }
  }

  function openIngredient(depId) {
    if (!detail || !isCatalogItem(depId) || depId === detail.id || overlay) return;
    var wide = isWideLayout();
    var body = els.itemPanel.querySelector('.item-panel-body');
    detail.history.push({
      id: detail.id,
      variant: detail.variant,
      scroll: wide && body ? body.scrollTop : 0,
      pageScroll: wide ? null : window.scrollY,
      viaId: depId
    });
    detail.id = depId;
    detail.variant = 0;
    renderItemPanel();
    updateSelectedTile();
    var freshBody = els.itemPanel.querySelector('.item-panel-body');
    if (freshBody) freshBody.scrollTop = 0;
    if (!wide) window.requestAnimationFrame(scrollPanelIntoView);
    announce('Открыт состав: ' + resolveItem(depId).name + '.');
  }

  function itemBack() {
    if (!detail || !detail.history.length) return;
    var currentId = detail.id;
    var wide = isWideLayout();
    var prev = detail.history.pop();
    detail.id = prev.id;
    detail.variant = prev.variant;
    renderItemPanel();
    updateSelectedTile();
    var body = els.itemPanel.querySelector('.item-panel-body');
    if (body) body.scrollTop = prev.scroll || 0;
    if (!wide) {
      if (prev.pageScroll !== null && prev.pageScroll !== undefined) window.scrollTo({ top: prev.pageScroll, behavior: 'auto' });
      else scrollPanelIntoView();
    }
    var target = body ? body.querySelector('.ing[data-dep-id="' + currentId + '"], .mini-node[data-dep-id="' + currentId + '"]') : null;
    if (!target) target = els.itemPanel.querySelector('.panel-back');
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  }

  function nextVariant() {
    if (!detail) return;
    var item = resolveItem(detail.id);
    if (!item.variants || item.variants.length < 2) return;
    var body = els.itemPanel.querySelector('.item-panel-body');
    var scroll = body ? body.scrollTop : 0;
    detail.variant = (detail.variant + 1) % item.variants.length;
    renderItemPanel();
    var freshBody = els.itemPanel.querySelector('.item-panel-body');
    if (freshBody) freshBody.scrollTop = scroll;
    var btn = els.itemPanel.querySelector('.variant-btn');
    if (btn) {
      try { btn.focus({ preventScroll: true }); } catch (err) { btn.focus(); }
    }
    announce('Вариант состава ' + (detail.variant + 1) + ' из ' + item.variants.length + '.');
  }

  /* Обработчики */
  els.heroBtn.addEventListener('click', openHeroPicker);
  els.allToggle.addEventListener('click', function () { setAllMode(!state.allItems); });
  els.search.addEventListener('input', function () { setQuery(els.search.value, { sync: false }); });
  els.searchClear.addEventListener('click', function () { clearSearch(); });
  els.emptyClear.addEventListener('click', function () { clearSearch(); });

  els.shopResults.addEventListener('click', function (event) {
    var star = event.target.closest('.tile-star');
    if (star) {
      toggleFavorite(star.dataset.favId);
      return;
    }
    var tile = event.target.closest('.tile');
    if (tile) {
      openItem(tile.dataset.itemId);
      return;
    }
    var tab = event.target.closest('.cat-tab');
    if (tab) {
      var cat = tab.dataset.category;
      if (!CATS.some(function (c) { return c.id === cat; })) return;
      state.category = cat;
      state.page = 1;
      state.query = '';
      syncSearchInput();
      renderControls();
      renderAllMode();
      updateSelectedTile();
      scrollResultsToTop();
      persist();
      var activeTab = $('catTab-' + cat);
      if (activeTab) activeTab.focus({ preventScroll: true });
      return;
    }
    var pageBtn = event.target.closest('.pager-btn');
    if (pageBtn && !pageBtn.disabled) {
      var delta = parseInt(pageBtn.dataset.pageDelta, 10) || 0;
      if (!delta) return;
      state.page = Math.max(1, state.page + delta);
      renderAllMode();
      updateSelectedTile();
      scrollResultsToTop();
      persist();
      announce('Страница ' + state.page + '.');
    }
  });

  els.allTabs.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    var tabs = Array.prototype.slice.call(els.allTabs.querySelectorAll('.cat-tab'));
    var idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;
    event.preventDefault();
    var next = tabs[(idx + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    next.click();
  });

  els.overlayRoot.addEventListener('click', function (event) {
    var target = event.target.closest('[data-action]');
    if (!target || !els.overlayRoot.contains(target)) return;
    var action = target.dataset.action;
    if (action === 'close-overlay') {
      if (target.classList.contains('scrim') && event.target !== target) return;
      closeOverlay();
    } else if (action === 'pick-hero') {
      selectHero(target.dataset.hero || '');
    } else if (action === 'hero-search-clear') {
      if (overlay && overlay.type === 'hero') {
        overlay.query = '';
        var field = $('heroSearch');
        var clear = $('heroSearchClear');
        if (field) { field.value = ''; field.focus({ preventScroll: true }); }
        if (clear) clear.hidden = true;
        renderHeroOptions();
      }
    }
  });

  els.itemPanel.addEventListener('click', function (event) {
    var target = event.target.closest('[data-action]');
    if (!target || !els.itemPanel.contains(target)) return;
    var action = target.dataset.action;
    if (action === 'detail-close') closeDetail();
    else if (action === 'toggle-favorite' && detail) toggleFavorite(detail.id);
    else if (action === 'item-back') itemBack();
    else if (action === 'open-ingredient') openIngredient(target.dataset.depId);
    else if (action === 'variant-next') nextVariant();
  });

  els.favoritesPanel.addEventListener('click', function (event) {
    var open = event.target.closest('[data-fav-open]');
    if (open) {
      openItem(open.dataset.favOpen);
      return;
    }
    var remove = event.target.closest('[data-fav-remove]');
    if (remove) {
      toggleFavorite(remove.dataset.favRemove);
      var opener = els.favoritesPanel.querySelector('[data-fav-open]');
      if (opener) {
        try { opener.focus({ preventScroll: true }); } catch (err) { opener.focus(); }
      }
    }
  });

  els.overlayRoot.addEventListener('input', function (event) {
    if (!overlay || overlay.type !== 'hero' || event.target.id !== 'heroSearch') return;
    overlay.query = event.target.value;
    var clear = $('heroSearchClear');
    if (clear) clear.hidden = overlay.query.length === 0;
    renderHeroOptions();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (overlay) {
        event.preventDefault();
        closeOverlay();
      } else if (detail) {
        var activeTag = document.activeElement ? document.activeElement.tagName : '';
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          event.preventDefault();
          closeDetail();
        }
      }
      return;
    }
    if (!overlay) return;
    if (event.key !== 'Tab') return;
    var nodes = focusableIn(els.overlayRoot);
    if (!nodes.length) {
      event.preventDefault();
      return;
    }
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    var active = document.activeElement;
    if (!els.overlayRoot.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'), function (link) {
    link.addEventListener('click', function (event) {
      if (link.dataset.nav === 'shop') {
        event.preventDefault();
        if (overlay) closeOverlay({ restoreFocus: false });
        if (detail) closeDetail({ restoreScroll: false, focus: false });
        window.scrollTo({ top: 0, behavior: 'auto' });
        persist();
      } else if (overlay) {
        closeOverlay({ restoreFocus: false });
        persist();
      }
    });
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') persist();
  });
  window.addEventListener('scroll', function () {
    window.clearTimeout(window.__shopScrollTimer);
    window.__shopScrollTimer = window.setTimeout(function () { persist(); }, 140);
  }, { passive: true });
  window.addEventListener('pagehide', function () {
    if (overlay) closeOverlay({ restoreFocus: false });
    persist();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && overlay) closeOverlay({ restoreFocus: false });
  });
  window.addEventListener('resize', updateStickyMetrics);
  if ('ResizeObserver' in window) {
    new ResizeObserver(updateStickyMetrics).observe(els.shopTop);
  }

  window.addEventListener('resize', fitTreeToPanel);

  /* Старт */
  loadState();
  loadFavorites();
  renderAll({ syncSearch: true, save: false });
  renderFavoritesPanel();
  renderItemPanel();
  updateStickyMetrics();
  window.requestAnimationFrame(function () {
    if (savedScroll > 0) window.scrollTo(0, savedScroll);
    persist();
  });
})();
