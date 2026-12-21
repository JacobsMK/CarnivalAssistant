"""Финальные сборки «Балагана безумия» из публичного OpenDota API.

Храним только открытые сведения матча: герой, результат, длительность и
финальные предметы игроков. Личных токенов и закрытых данных здесь нет.
"""
from __future__ import annotations
import calendar
import json
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
LOCAL = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / 'CarnivalAssistant'
CUTOFF = calendar.timegm((2026, 12, 1, 0, 0, 0))
API = 'https://api.opendota.com/api'
REF = json.loads((APP_DIR / 'data' / 'opendota_ref.json').read_text(encoding='utf-8'))
SEED = APP_DIR / 'data' / 'match_history_seed.json'
HERO_ALIASES = {'Bex': 'Bex & Bogg'}
# Единичные служебные/мусорные записи финального инвентаря: расходники и
# свитки рецептов. В официальных пулах героев их нет; в статистику не берём.
NOISE_ITEMS = {'item_flying_courier', 'item_enchanted_mango', 'item_bottle', 'item_branches',
               '#148', '#258', '#243', '#234', '#150', '#72', '#179', '#76', '#169'}


def _owner_profile_id():
    """Локальный профиль для обновления истории; в поставку его идентификатор не входит."""
    value = os.environ.get('CARNIVAL_PROFILE_ACCOUNT_ID', '').strip()
    if not value:
        try:
            value = (LOCAL / 'profile_account_id.txt').read_text(encoding='utf-8').strip()
        except OSError:
            return None
    return int(value) if value.isdigit() else None


def compact_match(detail: dict, owner_id=None):
    """Оставить только героя, победу и финальные предметы, без идентификаторов игроков."""
    if not detail or detail.get('game_mode') != 19 or detail.get('lobby_type') != 12: return None
    if int(detail.get('start_time') or 0) < CUTOFF: return None
    players = detail.get('players') or []
    # Обычные пользовательские матчи с киллами сюда не попадают.
    if not 1 <= len(players) <= 4 or any(int(p.get('kills') or 0) for p in players): return None
    rows = []
    for p in players:
        hid = str(p.get('hero_id') or '')
        hero = REF['heroes'].get(hid)
        if not hero: continue
        items = []
        for slot in range(6):
            num = p.get('item_' + str(slot))
            if not num: continue
            items.append(REF['items'].get(str(num), '#' + str(num)))
        row = {'hero_id': int(hid), 'hero': hero, 'win': bool(p.get('win')), 'items': items}
        if owner_id is not None and p.get('account_id') == owner_id:
            row['owner'] = True
        rows.append(row)
    if not rows: return None
    return {'match_id': int(detail['match_id']), 'start_time': int(detail['start_time']),
            'duration': int(detail.get('duration') or 0), 'players': rows}


def aggregate(raw: dict, owner_id=None):
    heroes, mine, totals = {}, {}, {}
    matches = sorted(raw.values(), key=lambda m: m.get('start_time', 0))
    for m in matches:
        for p in m.get('players', []):
            hero = HERO_ALIASES.get(p['hero'], p['hero'])
            is_owner = p.get('owner') is True or (owner_id is not None and p.get('account_id') == owner_id)
            for bucket in (heroes, mine if is_owner else None):
                if bucket is None: continue
                h = bucket.setdefault(hero, {'games': 0, 'wins': 0, 'final_items': {}, 'item_wins': {}})
                won = int(bool(p.get('win')))
                h['games'] += 1; h['wins'] += won
                for iid in p.get('items', []):
                    if iid in NOISE_ITEMS: continue
                    h['final_items'][iid] = h['final_items'].get(iid, 0) + 1
                    h['item_wins'][iid] = h['item_wins'].get(iid, 0) + won
                    if bucket is heroes: totals[iid] = totals.get(iid, 0) + 1
    return {'source': 'Steam Web API + OpenDota', 'matches': len(matches),
            'first_match': matches[0]['start_time'] if matches else 0,
            'last_match': matches[-1]['start_time'] if matches else 0,
            'heroes': heroes, 'my_heroes': mine, 'all_final_items': totals,
            'unknown_count': sum(v for k, v in totals.items() if k.startswith('#'))}


class OpenDotaStats:
    def __init__(self, path: Path | None = None, seed: Path | None = SEED, owner_id: int | None = None):
        self.path = path or (LOCAL / 'matches_raw.json')
        self.seed_path = seed if seed is not None else SEED
        self.owner_id = owner_id
        self.lock = threading.Lock()

    def _owner_id(self):
        return self.owner_id if self.owner_id is not None else _owner_profile_id()

    def _raw(self):
        # Встроенная выборка + всё, что уже успел собрать пользователь.
        # Порядок важен: локальные данные дополняют и перекрывают seed.
        matches, updated = {}, 0
        for p in (self.seed_path, self.path):
            try:
                data = json.loads(p.read_text(encoding='utf-8'))
                if isinstance(data, dict) and data.get('matches'):
                    matches.update(data['matches']); updated = max(updated, int(data.get('updated_at') or 0))
            except Exception:
                pass
        owner_id = self._owner_id()
        for m in matches.values():
            for player in m.get('players', []):
                legacy_id = player.pop('account_id', None)
                if owner_id is not None and legacy_id == owner_id:
                    player['owner'] = True
        return {'matches': matches, 'updated_at': updated}

    def snapshot(self):
        with self.lock: raw = self._raw()
        data = aggregate(raw['matches'], self._owner_id()); data['updated_at'] = raw.get('updated_at', 0)
        return data

    @staticmethod
    def _get(url: str, tries: int = 4):
        last = None
        for attempt in range(tries):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'CarnivalAssistant/2.0.0'})
                with urllib.request.urlopen(req, timeout=25) as r: return json.loads(r.read())
            except urllib.error.HTTPError as e:
                last = e
                if e.code in (429, 500, 502, 503) and attempt < tries - 1:
                    time.sleep(4 * (attempt + 1)); continue
                raise
        raise last

    def refresh(self):
        """Забрать новые матчи события. Старые и обычные игры игнорируются."""
        with self.lock:
            raw = self._raw(); matches = dict(raw['matches']); changed = False
            owner_id = self._owner_id()
            if owner_id is None:
                data = aggregate(matches)
                data['updated_at'] = raw.get('updated_at', 0)
                return {'ok': False, 'message': 'Обновление из OpenDota недоступно: локальный профиль не настроен.', **data}
            try:
                recent = self._get(f'{API}/players/{owner_id}/matches?lobby_type=12&significant=0')
                recent = [x for x in recent if int(x.get('start_time') or 0) >= CUTOFF]
                for m in recent:
                    mid = str(m['match_id'])
                    if mid in matches: continue
                    detail = self._get(f'{API}/matches/{mid}')
                    c = compact_match(detail, owner_id)
                    if c:
                        matches[mid] = c; changed = True
                    time.sleep(1.05)
                if changed or not self.path.exists():
                    self.path.parent.mkdir(parents=True, exist_ok=True)
                    tmp = self.path.with_suffix('.tmp')
                    tmp.write_text(json.dumps({'matches': matches, 'updated_at': int(time.time())}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                    os.replace(tmp, self.path)
                data = aggregate(matches, owner_id); data['updated_at'] = int(time.time())
                return {'ok': True, **data}
            except Exception as e:
                data = aggregate(matches, owner_id); data['updated_at'] = raw.get('updated_at', 0)
                return {'ok': False, 'message': f'OpenDota временно недоступна: {type(e).__name__}', **data}
