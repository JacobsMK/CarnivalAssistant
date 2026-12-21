"""Carnival Assistant — настольный справочник по «Балагану безумия».

Запускает отдельное окно и в фоне (только когда Dota 2 на переднем плане и включено
автоопределение) читает область инвентаря. Без ввода и чтения памяти игры. Сеть
используется только по кнопке обновления для загрузки новой версии.
"""
from __future__ import annotations
import argparse
import ctypes
import json
import os
import re
import sys
import threading
import time
from pathlib import Path

# Make local imports work both from source and from a PyInstaller one-file bundle.
if getattr(sys, 'frozen', False):
    ROOT = Path(sys._MEIPASS)
else:
    ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / 'app'
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import numpy as np
import cv2
import mss
import psutil
import win32gui
import win32process
from detector import ScreenDetector
from gsi import GSIReceiver, parse_gsi, ensure_gsi_config
from updater import check_for_update, download_update, get_staged_update, get_update_progress, defer_update, install_staged, UpdateError
from live_status import get_live_status
from shop_stats import ShopStats
from opendota_stats import OpenDotaStats

APP_NAME = 'Балаган безумия'
APP_ID = 'CarnivalAssistant'
LOCAL = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / APP_ID
LOCAL.mkdir(parents=True, exist_ok=True)
LOG_PATH = LOCAL / 'app.log'


def log(line: str):
    try:
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > 600_000:
            LOG_PATH.replace(LOG_PATH.with_suffix('.old.log'))
        with LOG_PATH.open('a', encoding='utf-8') as f:
            f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + line + '\n')
    except Exception:
        pass


def process_exe(hwnd=None):
    try:
        if hwnd is None: hwnd = win32gui.GetForegroundWindow()
        _, pid = win32process.GetWindowThreadProcessId(hwnd)
        return psutil.Process(pid).name().lower()
    except Exception:
        return ''


def dota_running():
    try:
        for p in psutil.process_iter(['name']):
            if (p.info.get('name') or '').lower() == 'dota2.exe':
                return True
    except Exception:
        pass
    return False


class Monitor:
    def __init__(self, catalog: dict, emit):
        self.emit = emit
        self.known = set(catalog['items'].keys())
        self.detector = ScreenDetector(APP_DIR / 'assets')
        self.shop_stats = ShopStats()
        self.last_shop_scan = 0.0
        self.pending_shop = None
        self.pending_shop_n = 0
        self.active_shop = None
        self.shop_empty_n = 0
        self.hero_lookup = getattr(self.detector, 'hero_lookup', {})
        self.enabled = True
        self.stop_evt = threading.Event()
        self.started = False
        self.lock = threading.Lock()
        self.gsi = GSIReceiver(self._on_gsi)
        self.gsi_last = 0.0
        self.gsi_counts = None
        self.gsi_hero = None
        self.gsi_gold = None
        self.gsi_sig = None
        self.gsi_affixes = {}
        self.gsi_affix_sig = ()
        self.gsi_listening = False
        self.gsi_config_ok = False
        self.gsi_note = ''
        self.screen_sig = None
        self.screen_affixes = {}
        self.screen_affix_sig = ()
        self.last_source = None
        self.last_emitted = None
        self.prev_roi = None
        self.pending_sig = None
        self.pending_affix_sig = None
        self.pending_counts = None
        self.pending_n = 0
        self.screen_hero = None
        self.pending_hero = None
        self.pending_hero_n = 0
        self.last_scan_time = 0.0
        self._suppressing_screen = False
        self._thread = None

    # ---- threads -------------------------------------------------------------
    def start(self, enabled=True):
        with self.lock:
            self.enabled = bool(enabled)
            if not self.started:
                self.started = True
                self.gsi_listening = self.gsi.start()
                if self.gsi_listening:
                    self.gsi_config_ok, self.gsi_note = ensure_gsi_config(self.gsi.port)
                    log(f'GSI listening on 127.0.0.1:{self.gsi.port}; config_ok={self.gsi_config_ok}')
                else:
                    self.gsi_note = 'Точное чтение из игры недоступно: локальный порт занят.'
                    log('GSI could not bind local port')
                self._thread = threading.Thread(target=self._run, daemon=True, name='inventory-monitor')
                self._thread.start()
        return self.status()

    def stop(self):
        self.stop_evt.set()
        try: self.gsi.stop()
        except Exception: pass

    def set_enabled(self, enabled):
        with self.lock:
            self.enabled = bool(enabled)
            if self.enabled:
                # force fresh state after a pause
                self.screen_sig = None; self.screen_affix_sig = (); self.prev_roi = None; self.pending_sig = None; self.pending_affix_sig = None; self.gsi_sig = None; self.gsi_affix_sig = ()

    def clear_auto(self):
        with self.lock:
            self.screen_sig = None; self.screen_affix_sig = (); self.prev_roi = None; self.pending_sig = None; self.pending_affix_sig = None
            self.gsi_sig = None; self.gsi_affix_sig = (); self.gsi_affixes = {}; self.last_emitted = None; self.last_source = None
            self.gsi_counts = None

    def status(self):
        return {
            'gsi_listening': self.gsi_listening, 'gsi_config_ok': self.gsi_config_ok,
            'gsi_note': self.gsi_note, 'port': self.gsi.port,
            'message': '' if self.gsi_listening else self.gsi_note,
        }

    def _canon_hero(self, hero):
        if not hero: return None
        key = re.sub(r'[^A-Z]', '', str(hero).upper())
        # GSI reports internal unit names for a few heroes.
        key = {'SHREDDER': 'TIMBERSAW', 'WINDRUNNER': 'WINDRANGER', 'BEX': 'BEXBOGG'}.get(key, key)
        return self.hero_lookup.get(key, hero)

    def _confirm_screen_hero(self, cand_hero):
        """Имя с HUD становится героем только после двух совпавших кадров."""
        if not cand_hero: return False
        if cand_hero == self.screen_hero:
            self.pending_hero = None; self.pending_hero_n = 0
            return False
        if cand_hero == self.pending_hero: self.pending_hero_n += 1
        else: self.pending_hero = cand_hero; self.pending_hero_n = 1
        if self.pending_hero_n >= 2:
            self.screen_hero = cand_hero; self.pending_hero = None; self.pending_hero_n = 0
            return True
        return False

    def _scan_shop(self, frame, hero):
        now = time.monotonic()
        if now - self.last_shop_scan < (3.0 if self.active_shop else 1.2): return
        self.last_shop_scan = now
        offers = self.detector.detect_shop_offers(frame)
        sig = tuple(sorted(iid for iid, name, dist in offers)) if len(offers) >= 2 else ()
        if sig:
            self.shop_empty_n = 0
            if sig == self.pending_shop: self.pending_shop_n += 1
            else: self.pending_shop, self.pending_shop_n = sig, 1
            if self.pending_shop_n >= 2 and sig != self.active_shop:
                h = self._canon_hero(hero or self.screen_hero or self.gsi_hero)
                old, new = set(self.active_shop or ()), set(sig)
                if self.active_shop and old < new:
                    # Тот же магазин: OCR сначала прочитал три плашки, затем все четыре.
                    # Дописываем пропавший товар в то же наблюдение, не увеличивая его число.
                    if h: self.shop_stats.add_to_last(h, list(new - old))
                    self.active_shop = sig
                    log(f'shop offers completed: hero={h} added={len(new - old)}')
                elif self.active_shop and new < old:
                    # Мигание одной плашки не создаёт новое открытие.
                    pass
                elif h:
                    self.active_shop = sig
                    self.shop_stats.record(h, list(sig))
                    log(f'shop offers recorded: hero={h} items={len(sig)}')
        else:
            self.pending_shop = None; self.pending_shop_n = 0
            if self.active_shop:
                self.shop_empty_n += 1
                if self.shop_empty_n >= 2: self.active_shop = None; self.shop_empty_n = 0

    # ---- GSI ----------------------------------------------------------------
    def _on_gsi(self, payload):
        parsed = parse_gsi(payload, self.known)
        if not parsed:
            return
        has_inventory, counts, hero, gold = parsed
        if not has_inventory:
            return
        hero = self._canon_hero(hero)
        # В режиме наблюдателя Dota продолжает присылать GSI, но инвентарь
        # локального игрока пуст: heroes=None, items={}, gold=None. Раньше такой
        # пустой пакет считался «свежим GSI» и на 20 секунд глушил чтение HUD.
        # Если в пакете нет ни предметов, ни героя, ни золота — это не данные
        # для сборки; не продлеваем gsi_last и даём работать распознаванию HUD.
        if not counts and hero is None and gold is None:
            return
        with self.lock:
            self.gsi_last = time.monotonic()
            self.gsi_counts = counts; self.gsi_hero = hero; self.gsi_gold = gold
            if not self.enabled:
                return
            # В режиме «Балаган безумия» GSI иногда не сообщает выбранного героя.
            # Тогда используем имя, прочитанное с HUD, и обновим UI, когда оно появится.
            shown_hero = hero or self.screen_hero
            sig = (tuple(sorted(counts.items())), shown_hero, gold)
            if sig == self.gsi_sig:
                return
            self.gsi_sig = sig
            self.last_source = 'gsi'
            self._emit_locked('gsi', counts, hero=shown_hero, gold=gold, affixes=self.gsi_affixes)

    # ---- publishing ----------------------------------------------------------
    def _emit_locked(self, source, counts, hero=None, gold=None, message='', affixes=None):
        affixes = {k: list(v) for k, v in (affixes or {}).items() if v}
        payload = {'source': source, 'counts': dict(counts), 'hero': hero, 'gold': gold, 'message': message, 'affixes': affixes,
                   'affix_count': sum(len(v) for v in affixes.values()), 'ts': int(time.time() * 1000)}
        self.last_emitted = payload
        if source != 'idle':
            # Короткая телеметрия для разбора: без имён, Steam ID и содержимого экрана.
            log(f'detected source={source} hero={hero} items={len(counts)} gold={gold}')
        try:
            self.emit(payload)
        except Exception as e:
            log(f'emit failed: {type(e).__name__}: {e}')

    # ---- screen loop ---------------------------------------------------------
    def _run(self):
        sct = None
        try:
            sct = mss.MSS()
        except Exception as e:
            log(f'mss init failed: {e}')
        idle_sent = False
        while not self.stop_evt.is_set():
            try:
                with self.lock:
                    enabled = self.enabled
                if not enabled:
                    time.sleep(0.25); continue
                now = time.monotonic()
                # Exact inventory from the game arrives by HTTP heartbeat/change.
                if now - self.gsi_last < 20.0:
                    self._suppressing_screen = True
                    idle_sent = False
                    # GSI carries exact items/gold/hero but no augment metadata.
                    # While Dota is foreground, read only the coloured socket marks
                    # from the HUD and attach them to the exact GSI inventory.
                    if sct is not None and dota_running() and process_exe() == 'dota2.exe':
                        try:
                            hwnd = win32gui.GetForegroundWindow()
                            l, t, r, b = win32gui.GetWindowRect(hwnd)
                            if r - l >= 900 and b - t >= 600:
                                shot = sct.grab({'left': l, 'top': t, 'width': r - l, 'height': b - t})
                                arr = np.asarray(shot)
                                frame = arr[:, :, :3].copy() if arr.ndim == 3 else arr
                                # Точные предметы пришли через GSI, но имя героя
                                # в этом режиме может отсутствовать. Читаем подпись HUD.
                                try:
                                    hero_changed = self._confirm_screen_hero(self.detector.detect_hero(frame))
                                except Exception:
                                    hero_changed = False
                                shown_hero = self.gsi_hero or self.screen_hero
                                self._scan_shop(frame, shown_hero)
                                if hero_changed and not self.gsi_hero:
                                    with self.lock:
                                        if self.enabled and time.monotonic() - self.gsi_last < 20.0 and self.gsi_counts is not None:
                                            self._emit_locked('gsi', self.gsi_counts, hero=self.screen_hero, gold=self.gsi_gold, affixes=self.gsi_affixes)
                                visible = self.detector.detect(frame)
                                if visible:
                                    affixes = {iid: list(rows) for iid, rows in self.detector.last_diagnostics.get('affixes', {}).items() if rows}
                                    affix_sig = tuple(sorted((iid, tuple((x.get('slot'), x.get('color')) for x in rows)) for iid, rows in affixes.items()))
                                    if affix_sig != self.gsi_affix_sig:
                                        with self.lock:
                                            if self.enabled and time.monotonic() - self.gsi_last < 20.0 and self.gsi_counts is not None:
                                                self.gsi_affix_sig = affix_sig
                                                self.gsi_affixes = affixes
                                                self._emit_locked('gsi', self.gsi_counts, hero=self.gsi_hero or self.screen_hero, gold=self.gsi_gold, affixes=affixes)
                        except Exception as e:
                            log(f'affix supplement failed: {type(e).__name__}: {e}')
                    time.sleep(0.45); continue
                if self._suppressing_screen:
                    # GSI went quiet: resume HUD recognition transparently.
                    self._suppressing_screen = False
                    self.prev_roi = None; self.screen_sig = None; self.screen_affix_sig = (); self.pending_sig = None; self.pending_affix_sig = None
                if not dota_running():
                    if self.last_source != 'idle':
                        with self.lock:
                            self.last_source = 'idle'
                            self.screen_sig = None; self.screen_affix_sig = (); self.screen_affixes = {}
                            self.pending_sig = None; self.pending_affix_sig = None; self.prev_roi = None
                            self.screen_hero = None; self.pending_hero = None; self.pending_hero_n = 0
                            self._emit_locked('idle', {}, message='Dota 2 не запущена. Добавьте предметы вручную или запустите игру.')
                    time.sleep(1.0); continue
                idle_sent = False
                fg = process_exe()
                if fg != 'dota2.exe':
                    # User is in our window or another app: keep the last detected set.
                    # When our window is focused, gameplay HUD is partly covered anyway.
                    self.prev_roi = None; self.pending_sig = None; self.pending_affix_sig = None
                    time.sleep(0.45); continue
                if sct is None:
                    time.sleep(1.0); continue
                hwnd = win32gui.GetForegroundWindow()
                l, t, r, b = win32gui.GetWindowRect(hwnd)
                if r - l < 900 or b - t < 600:
                    time.sleep(0.6); continue
                shot = sct.grab({'left': l, 'top': t, 'width': r - l, 'height': b - t})
                arr = np.asarray(shot)
                frame = arr[:, :, :3].copy() if arr.ndim == 3 else arr
                # Hero caption above the portrait, e.g. CRYSTAL MAIDEN. First read is
                # immediate; a change to another hero needs two matching reads.
                try:
                    cand_hero = self.detector.detect_hero(frame)
                except Exception:
                    cand_hero = None
                hero_changed = self._confirm_screen_hero(cand_hero)
                if hero_changed and self.screen_sig is not None and self.last_source == 'screen':
                    with self.lock:
                        if self.enabled and time.monotonic() - self.gsi_last >= 20.0:
                            self._emit_locked('screen', dict(self.screen_sig), hero=self.screen_hero, affixes=self.screen_affixes)
                self._scan_shop(frame, self.screen_hero)
                cur_roi = self.detector.roi_signature(frame)
                need_scan = self.pending_sig is not None or self.prev_roi is None or self.detector.roi_changed(self.prev_roi, cur_roi)
                self.prev_roi = cur_roi
                if need_scan:
                    counts = self.detector.detect(frame)
                    sig = tuple(sorted(counts.items()))
                    affixes = {iid: list(rows) for iid, rows in self.detector.last_diagnostics.get('affixes', {}).items() if rows}
                    affix_sig = tuple(sorted((iid, tuple((r.get('slot'), r.get('color')) for r in rows)) for iid, rows in affixes.items()))
                    with self.lock:
                        if not self.enabled:
                            continue
                        # GSI may have arrived while the (slower) screen scan was running;
                        # in that case exact game data always wins.
                        if time.monotonic() - self.gsi_last < 20.0:
                            self.pending_sig = None; self.pending_affix_sig = None; self.prev_roi = None
                            continue
                        if sig == self.screen_sig and affix_sig == self.screen_affix_sig:
                            self.pending_sig = None; self.pending_affix_sig = None; self.pending_counts = None; self.pending_n = 0
                        else:
                            if sig == self.pending_sig and affix_sig == self.pending_affix_sig:
                                self.pending_n += 1
                            else:
                                self.pending_sig = sig; self.pending_affix_sig = affix_sig; self.pending_counts = counts; self.pending_n = 1
                            # First inventory read is immediate; later changes need two matching scans.
                            if self.screen_sig is None or self.pending_n >= 2:
                                self.screen_sig = sig
                                self.screen_affix_sig = affix_sig
                                self.screen_affixes = affixes
                                self.last_source = 'screen'
                                self.pending_sig = None; self.pending_affix_sig = None; self.pending_counts = None; self.pending_n = 0
                                self._emit_locked('screen', counts, hero=self.screen_hero, affixes=affixes)
                    if self.pending_sig is not None:
                        time.sleep(0.18)  # confirmation read for the same new grid
                        continue
                time.sleep(0.55)
            except Exception as e:
                log(f'monitor error: {type(e).__name__}: {e}')
                time.sleep(1.0)


class Api:
    def __init__(self, monitor: Monitor):
        self._monitor = monitor
        self._matches = OpenDotaStats()
        self._window = None

    def set_language(self, lang='ru'):
        """Запоминает выбранный язык и переводит заголовок окна."""
        titles = {
            'ru': 'Балаган безумия — карманный справочник',
            'en': 'Балаган безумия — Pocket Guide',
            'zh': 'Балаган безумия — 随身指南',
            'ja': 'Балаган безумия — ポケットガイド',
            'ko': 'Балаган безумия — 포켓 가이드',
        }
        code = str(lang or 'ru')
        if code not in titles:
            code = 'ru'
        try:
            (LOCAL / 'language.txt').write_text(code, encoding='utf-8')
        except Exception:
            pass
        if self._window is not None:
            try:
                self._window.title = titles[code]
            except Exception:
                pass
        return {'ok': True, 'lang': code}

    def start_monitor(self, enabled=True):
        return self._monitor.start(bool(enabled))

    def set_monitoring(self, enabled):
        self._monitor.set_enabled(bool(enabled)); return {'ok': True}

    def clear_auto(self):
        self._monitor.clear_auto(); return {'ok': True}

    def get_status(self):
        return self._monitor.status()

    def get_shop_stats(self, hero=None):
        return self._monitor.shop_stats.snapshot(hero)

    def get_match_stats(self):
        return self._matches.snapshot()

    def get_live_status(self, force=False):
        try:
            return get_live_status(bool(force))
        except Exception as e:
            log(f'live status failed: {type(e).__name__}: {e}')
            return {'ok': False, 'offline': True, 'message': 'Не удалось получить расписание обновлений.'}

    def refresh_matches(self):
        return self._matches.refresh()

    def check_update(self):
        try:
            return check_for_update()
        except UpdateError as e:
            return {'ok': False, 'current': '', 'latest': '', 'update_available': False, 'message': str(e)}
        except Exception as e:
            log(f'update check failed: {type(e).__name__}: {e}')
            return {'ok': False, 'message': 'Не удалось проверить обновление. Попробуй ещё раз.'}

    def get_staged_update(self):
        try:
            return get_staged_update()
        except Exception as e:
            log(f'staged update check failed: {type(e).__name__}: {e}')
            return {'ok': True, 'staged': False, 'ready': False, 'current': ''}

    def get_update_progress(self):
        try:
            return get_update_progress()
        except Exception:
            return {'active': False, 'percent': 0, 'downloaded': 0, 'total': 0}

    def download_update(self):
        try:
            return download_update()
        except UpdateError as e:
            return {'ok': False, 'message': str(e)}
        except Exception as e:
            log(f'update download failed: {type(e).__name__}: {e}')
            return {'ok': False, 'message': 'Не удалось загрузить обновление. Попробуй ещё раз.'}

    def defer_update(self, version=''):
        try:
            return defer_update(version)
        except Exception as e:
            log(f'defer update failed: {type(e).__name__}: {e}')
            return {'ok': False, 'message': 'Не удалось сохранить обновление.'}

    def install_update(self):
        try:
            result = install_staged(os.getpid())
            if result.get('ok'):
                def leave_for_helper():
                    time.sleep(1.5)
                    os._exit(0)
                threading.Thread(target=leave_for_helper, daemon=True, name='update-exit').start()
            return result
        except UpdateError as e:
            return {'ok': False, 'message': str(e)}
        except Exception as e:
            log(f'update install failed: {type(e).__name__}: {e}')
            return {'ok': False, 'message': 'Не удалось установить обновление. Попробуй ещё раз.'}


def make_icon(path: Path):
    """Native window icon from the approved UI Kit v1.0 emblem (assets/app.ico, 16–256 px)."""
    try:
        src = APP_DIR / 'assets' / 'app.ico'
        if not src.is_file():
            raise FileNotFoundError(src)
        path.write_bytes(src.read_bytes())
    except Exception as e:
        log(f'icon generation failed: {e}')


def main():
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument('--smoke', action='store_true')
    args, _ = ap.parse_known_args()

    # One running instance avoids two windows competing for the GSI loopback port.
    mutex = ctypes.windll.kernel32.CreateMutexW(None, False, 'Local\\CarnivalAssistant_BAK_2026')
    if ctypes.windll.kernel32.GetLastError() == 183 and not args.smoke:
        try: ctypes.windll.user32.MessageBoxW(None, '«Балаган безумия» уже открыт. Найдите его окно на панели задач.', APP_NAME, 0x40)
        except Exception: pass
        return 0

    catalog = json.loads((APP_DIR / 'data' / 'catalog.json').read_text(encoding='utf-8'))
    holder = {'window': None}

    def emit_js(payload):
        w = holder['window']
        if w is None: return
        js = 'window.onDetectedInventory && window.onDetectedInventory(' + json.dumps(payload, ensure_ascii=False) + ');'
        w.evaluate_js(js)

    monitor = Monitor(catalog, emit_js)
    api = Api(monitor)
    log('application start')

    # Toolbar/window icon.
    icon_path = LOCAL / 'icon.ico'
    make_icon(icon_path)

    # Windows uses Python.NET on .NET Framework (legacy netfx). Its native loader
    # accepts the Python.Runtime.dll path only up to ~100 characters. The portable
    # kit must therefore be installed in a short folder such as %LOCALAPPDATA%\CA
    # or %USERPROFILE%\Apps\CarnivalAssistant (a short installation folder is recommended).
    # An explicitly supplied CoreCLR runtime is still respected for development.
    if os.environ.get('PYTHONNET_RUNTIME') == 'coreclr':
        try:
            import clr
            for assembly in ('System.Windows.Forms', 'Microsoft.Win32.SystemEvents', 'System.Drawing.Common'):
                clr.AddReference(assembly)
        except Exception as e:
            log(f'CoreCLR preload warning: {type(e).__name__}: {e}')
    try:
        import webview
    except Exception as e:
        log(f'pywebview import failed: {e}')
        raise

    storage = LOCAL / 'WebView2'
    storage.mkdir(parents=True, exist_ok=True)
    url = (APP_DIR / 'index.html').resolve().as_uri()
    window_titles = {
        'ru': 'Балаган безумия — карманный справочник',
        'en': 'Балаган безумия — Pocket Guide',
        'zh': 'Балаган безумия — 随身指南',
        'ja': 'Балаган безумия — ポケットガイド',
        'ko': 'Балаган безумия — 포켓 가이드',
    }
    try:
        saved_lang = (LOCAL / 'language.txt').read_text(encoding='utf-8').strip()
    except Exception:
        saved_lang = 'ru'
    window = webview.create_window(
        window_titles.get(saved_lang, window_titles['ru']), url, js_api=api,
        width=1480, height=950, min_size=(1000, 700), resizable=True,
        background_color='#0b0912', text_select=True, hidden=bool(args.smoke), focus=not bool(args.smoke),
    )
    holder['window'] = window
    api._window = window
    if args.smoke:
        def _smoke_probe():
            try:
                time.sleep(5.0)
                js = "JSON.stringify({title:document.title, inv:document.querySelector('#invCount')?.textContent, status:document.querySelector('#detectorText')?.textContent, recipes:document.querySelectorAll('.recipe-card').length, meta:window.CARNIVAL_DATA?.meta?.version})"
                result = window.evaluate_js(js)
                print('SMOKE', result, flush=True)
                log('SMOKE ' + str(result))
            except Exception as e:
                print('SMOKE_ERROR', type(e).__name__, str(e), flush=True)
                log('SMOKE_ERROR ' + type(e).__name__ + ' ' + str(e))
            finally:
                time.sleep(0.7)
                try: window.destroy()
                except Exception: pass
        threading.Thread(target=_smoke_probe, daemon=True, name='smoke-probe').start()
    try:
        webview.start(gui='edgechromium', private_mode=False, storage_path=str(storage), icon=str(icon_path), debug=False)
    finally:
        monitor.stop()
        log('application stop')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
