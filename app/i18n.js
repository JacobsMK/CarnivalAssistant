/* Локализация «Багалана безумия»: русский — исходные строки интерфейса,
   остальные языки подставляются по словарю. Работает без сети. */
(function () {
  'use strict';
  const LANGS = ['ru', 'en', 'zh', 'ja', 'ko'];
  const HTML_LANG = { ru: 'ru', en: 'en', zh: 'zh-CN', ja: 'ja', ko: 'ko' };
  const LS_KEY = 'carnival.lang.v1';
  let lang = 'ru';
  try { lang = localStorage.getItem(LS_KEY) || 'ru'; } catch (_) {}
  if (!LANGS.includes(lang)) lang = 'ru';
  window.CARNIVAL_LANG = lang;
  try { document.documentElement.lang = HTML_LANG[lang]; } catch (_) {}

  // Данные предметов: официальные названия, описания и подписи характеристик.
  // Наложение делается до запуска app.js, исходный русский каталог не меняется.
  const DATA = window.CARNIVAL_DATA;
  const OVERLAY = (window.CARNIVAL_I18N_DATA || {})[lang];
  if (lang !== 'ru' && DATA && OVERLAY) {
    for (const [id, rec] of Object.entries(OVERLAY.items || {})) {
      const it = DATA.items[id];
      if (!it) continue;
      if (rec.name_ru) it.name_ru = rec.name_ru;
      it.desc_ru = rec.desc_ru || '';
      it.desc_loc = 1;
      if (rec.desc_kind) it.desc_kind = rec.desc_kind;
    }
    for (const it of Object.values(DATA.items || {})) {
      for (const s of it.stats || []) if (OVERLAY.labels && OVERLAY.labels[s.label]) s.label = OVERLAY.labels[s.label];
    }
  }

  const MESSAGES = (window.CARNIVAL_MESSAGES || {})[lang] || null;
  if (lang === 'ru' || !MESSAGES) {
    const note = document.getElementById('languageNote');
    if (note) note.textContent = '';
    window.CarnivalI18n = { lang, setLang() {}, refresh() {} };
    return;
  }

  // Шаблоны с подстановками {x}, {n}, {v} и точные строки.
  const exact = Object.create(null);
  const templates = [];
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [ru, tr] of Object.entries(MESSAGES)) {
    if (!tr) continue;
    if (ru.includes('{')) {
      const names = [];
      const parts = ru.split(/(\{[a-z]+\})/);
      let pat = '^';
      for (const p of parts) {
        const m = /^\{([a-z]+)\}$/.exec(p);
        if (m) { pat += '(.+?)'; names.push(m[1]); } else pat += escRe(p);
      }
      pat += '$';
      templates.push({ re: new RegExp(pat), names, tr });
    } else exact[ru] = tr;
  }
  // Длинные шаблоны проверяем раньше коротких.
  templates.sort((a, b) => b.re.source.length - a.re.source.length);

  function translateString(value) {
    if (!value || !/[А-Яа-яЁё]/.test(value)) return value;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
    const core = m[2];
    let tr = exact[core];
    if (tr === undefined) {
      for (const t of templates) {
        const mm = t.re.exec(core);
        if (!mm) continue;
        tr = t.tr;
        for (let i = 0; i < t.names.length; i++) tr = tr.split('{' + t.names[i] + '}').join(mm[i + 1]);
        break;
      }
    }
    if (tr === undefined) return value;
    return m[1] + tr + m[3];
  }

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA']);
  const textState = new WeakMap();
  const attrState = new WeakMap();
  const ATTRS = ['title', 'placeholder', 'aria-label'];

  function translateTextNode(node) {
    const parent = node.parentElement;
    if (!parent || SKIP.has(parent.tagName)) return;
    if (!/[А-Яа-яЁё]/.test(node.nodeValue || '')) return;
    let rec = textState.get(node);
    // Строку мог заменить сам интерфейс после перерисовки: тогда это новый оригинал.
    if (!rec || node.nodeValue !== rec.applied) rec = { orig: node.nodeValue, applied: node.nodeValue };
    rec.applied = translateString(rec.orig);
    textState.set(node, rec);
    if (node.nodeValue !== rec.applied) node.nodeValue = rec.applied;
  }

  function translateAttr(el, name) {
    if (!el || !el.getAttribute) return;
    const v = el.getAttribute(name);
    if (v == null || !/[А-Яа-яЁё]/.test(v)) return;
    let map = attrState.get(el);
    if (!map) { map = new Map(); attrState.set(el, map); }
    let rec = map.get(name);
    if (!rec || v !== rec.applied) rec = { orig: v, applied: v };
    rec.applied = translateString(rec.orig);
    map.set(name, rec);
    if (v !== rec.applied) el.setAttribute(name, rec.applied);
  }

  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) { translateTextNode(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (SKIP.has(root.tagName)) return;
      for (const a of ATTRS) if (root.hasAttribute(a)) translateAttr(root, a);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === Node.TEXT_NODE) translateTextNode(n);
      else if (n.nodeType === Node.ELEMENT_NODE) {
        if (SKIP.has(n.tagName)) continue;
        for (const a of ATTRS) if (n.hasAttribute(a)) translateAttr(n, a);
      }
    }
  }

  let scheduled = false;
  const pending = [];
  function flush() {
    scheduled = false;
    const roots = pending.splice(0, pending.length);
    for (const r of roots) { try { translateTree(r); } catch (_) {} }
  }
  const observer = new MutationObserver(list => {
    if (scheduled) return;
    for (const m of list) {
      if (m.type === 'characterData') pending.push(m.target);
      else if (m.type === 'attributes') translateAttr(m.target, m.attributeName);
      else if (m.type === 'childList') for (const n of m.addedNodes) pending.push(n);
    }
    if (pending.length && !scheduled) { scheduled = true; queueMicrotask(flush); }
  });

  function start() {
    translateTree(document.documentElement);
    const titles = {
      en: 'Балаган безумия — Pocket Guide',
      zh: 'Балаган безумия — 随身指南',
      ja: 'Балаган безумия — ポケットガイド',
      ko: 'Балаган безумия — 포켓 가이드',
    };
    if (titles[lang]) document.title = titles[lang];
    const note = document.getElementById('languageNote');
    if (note) note.textContent = lang === 'ko' ? '일부 아이템 설명은 아직 영어로 표시됩니다.' : '';
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();

  window.CarnivalI18n = {
    lang,
    translate: translateString,
    refresh() { flush(); translateTree(document.body); },
    setLang(next) {
      if (!LANGS.includes(next)) return;
      try { localStorage.setItem(LS_KEY, next); } catch (_) {}
      location.reload();
    },
  };
})();
