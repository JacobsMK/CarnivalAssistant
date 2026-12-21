"""Official Dota 2 Game State Integration receiver (localhost only).

Dota posts JSON to a local address when a config exists in its cfg/gamestate_integration
folder. No game memory is read and no input is sent to the game.
"""
from __future__ import annotations
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable


def _find_inventory_blocks(obj, path=()):
    blocks = []
    if isinstance(obj, dict):
        slots = [v for k, v in obj.items() if re.fullmatch(r'slot\d+', str(k), re.I) and isinstance(v, dict)]
        if slots:
            blocks.append((path, slots))
        for k, v in obj.items():
            if isinstance(v, dict):
                blocks.extend(_find_inventory_blocks(v, path + (str(k),)))
    return blocks


def normalize_gsi_name(name: str) -> str:
    name = str(name or '').strip().lower()
    if not name or name == 'empty':
        return ''
    if not name.startswith('item_'):
        name = 'item_' + name
    return name


def parse_gsi(payload: dict, known_items: set[str] | None = None):
    """Return (has_inventory, counts, hero, gold) or None for unrelated messages."""
    if not isinstance(payload, dict):
        return None
    items = payload.get('items')
    if not isinstance(items, dict):
        return (False, {}, None, None)
    blocks = _find_inventory_blocks(items)
    if not blocks:
        return (True, {}, None, None)
    # GSI normally sends one block for the local player's slots. If spectator data is
    # present too, prefer the shortest path (the local block sits closest to "items").
    blocks.sort(key=lambda b: len(b[0]))
    counts = {}
    for slot in blocks[0][1]:
        iid = normalize_gsi_name(slot.get('name'))
        if not iid:
            continue
        if known_items is not None and iid not in known_items:
            # Some builds may omit the item_ prefix; try one more spelling.
            if 'item_' + iid in known_items:
                iid = 'item_' + iid
            else:
                continue
        counts[iid] = counts.get(iid, 0) + 1
    hero = None
    try:
        raw_hero = payload.get('hero', {}).get('localplayer', {}).get('name')
        if raw_hero and isinstance(raw_hero, str):
            hero = raw_hero.replace('npc_dota_hero_', '').replace('_', ' ').title()
    except Exception:
        pass
    gold = None
    try:
        lp = payload.get('player', {}).get('localplayer', {})
        for k in ('gold', 'player_gold'):
            if isinstance(lp, dict) and k in lp and lp[k] is not None:
                gold = int(float(lp[k])); break
    except Exception:
        pass
    return (True, counts, hero, gold)


class GSIReceiver:
    def __init__(self, callback: Callable[[dict], None], preferred_port: int = 39871):
        self.callback = callback
        self.preferred_port = preferred_port
        self.server = None
        self.port = None
        self.thread = None
        self._httpd = None

    def start(self):
        last_err = None
        for port in range(self.preferred_port, self.preferred_port + 12):
            try:
                receiver = self

                class Handler(BaseHTTPRequestHandler):
                    def do_POST(self):
                        try:
                            n = int(self.headers.get('Content-Length', '0'))
                            if n <= 0 or n > 4 * 1024 * 1024:
                                self.send_response(413); self.end_headers(); return
                            raw = self.rfile.read(n)
                            payload = json.loads(raw.decode('utf-8', 'replace'))
                            receiver.callback(payload)
                            self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
                        except Exception:
                            try:
                                self.send_response(200); self.end_headers()
                            except Exception:
                                pass

                    def do_GET(self):
                        self.send_response(200); self.send_header('Content-Type', 'text/plain; charset=utf-8'); self.end_headers(); self.wfile.write('Carnival Assistant GSI'.encode('utf-8'))

                    def log_message(self, *args):
                        return

                httpd = ThreadingHTTPServer(('127.0.0.1', port), Handler)
                httpd.daemon_threads = True
                self._httpd = httpd
                self.port = port
                self.thread = threading.Thread(target=httpd.serve_forever, kwargs={'poll_interval': 0.2}, daemon=True, name='gsi-http')
                self.thread.start()
                return True
            except OSError as e:
                last_err = e
                continue
        return False

    def stop(self):
        try:
            if self._httpd: self._httpd.shutdown(); self._httpd.server_close()
        except Exception:
            pass


def find_dota_dirs() -> list[Path]:
    """Find Dota 2 installations from Steam libraries without relying on one drive."""
    candidates = []
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Valve\Steam') as k:
            steam = Path(winreg.QueryValueEx(k, 'SteamPath')[0])
        candidates.append(steam)
        libs = []
        for vdf in [steam / 'steamapps' / 'libraryfolders.vdf', steam / 'config' / 'libraryfolders.vdf']:
            if vdf.exists():
                text = vdf.read_text(encoding='utf-8', errors='replace')
                for m in re.finditer(r'"path"\s+"([^"]+)"', text):
                    libs.append(Path(m.group(1).replace('\\\\', '\\')))
        candidates.extend(libs)
    except Exception:
        pass
    candidates += [Path(r'C:\Program Files (x86)\Steam'), Path(r'C:\Program Files\Steam'), Path(r'D:\SteamLibrary'), Path(r'E:\SteamLibrary')]
    out = []
    seen = set()
    for base in candidates:
        for p in [base / 'steamapps' / 'common' / 'dota 2 beta', base / 'steamapps' / 'common' / 'Dota 2 beta']:
            try:
                key = str(p.resolve()).lower()
            except Exception:
                key = str(p).lower()
            if key in seen: continue
            seen.add(key)
            if (p / 'game' / 'dota').is_dir(): out.append(p)
    return out


def ensure_gsi_config(port: int) -> tuple[bool, str]:
    dirs = find_dota_dirs()
    if not dirs:
        return False, 'Папка Dota 2 не найдена — точное чтение из игры недоступно.'
    dota = dirs[0]
    cfg_dir = dota / 'game' / 'dota' / 'cfg' / 'gamestate_integration'
    try:
        cfg_dir.mkdir(parents=True, exist_ok=True)
        cfg = cfg_dir / 'gamestate_integration_carnival_assistant.cfg'
        content = '\n'.join([
            '"Carnival Assistant — inventory only"',
            '{',
            f'    "uri"          "http://127.0.0.1:{port}/"',
            '    "timeout"      "5.0"',
            '    "buffer"       "0.1"',
            '    "throttle"     "0.1"',
            '    "heartbeat"    "10.0"',
            '    "data"',
            '    {',
            '        "provider"     "1"',
            '        "map"          "1"',
            '        "player"       "1"',
            '        "hero"         "1"',
            '        "items"        "1"',
            '    }',
            '}',
            '',
        ])
        if not cfg.exists() or cfg.read_text(encoding='utf-8', errors='replace') != content:
            cfg.write_text(content, encoding='utf-8')
        return True, str(cfg)
    except Exception as e:
        return False, f'Не удалось подготовить точное чтение из игры: {type(e).__name__}.'
