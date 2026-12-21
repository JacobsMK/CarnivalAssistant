"""Локальная статистика предложений магазина по героям.

Каждое новое открытие магазина с другим набором увеличивает счётчики один раз.
Данные никогда не отправляются наружу и лежат в LOCALAPPDATA пользователя.
"""
from __future__ import annotations
import json
import os
import threading
import time
from pathlib import Path

LOCAL = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / 'CarnivalAssistant'


class ShopStats:
    def __init__(self, path: Path | None = None):
        self.path = path or (LOCAL / 'shop_stats.json')
        self.lock = threading.Lock()

    def _load(self):
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
            if isinstance(data, dict) and isinstance(data.get('heroes'), dict): return data
        except Exception:
            pass
        return {'version': 1, 'heroes': {}}

    def record(self, hero: str, item_ids: list[str]):
        if not hero or not item_ids: return None
        now = int(time.time())
        with self.lock:
            data = self._load(); heroes = data.setdefault('heroes', {})
            h = heroes.setdefault(hero, {'observations': 0, 'offers': {}})
            h['observations'] = int(h.get('observations', 0)) + 1
            h['last_seen'] = now
            offers = h.setdefault('offers', {})
            for iid in item_ids:
                o = offers.setdefault(iid, {'count': 0}); o['count'] = int(o.get('count', 0)) + 1; o['last_seen'] = now
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix('.tmp'); tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            os.replace(tmp, self.path)
            return h

    def snapshot(self, hero: str | None = None):
        with self.lock: data = self._load()
        heroes = data.get('heroes', {})
        if hero is not None: return {'hero': hero, **(heroes.get(hero) or {'observations': 0, 'offers': {}})}
        return data

    def add_to_last(self, hero: str, item_ids: list[str]):
        """Дописать пропущенные OCR товары к уже учтённому открытию магазина."""
        if not hero or not item_ids: return
        now = int(time.time())
        with self.lock:
            data = self._load(); h = data.get('heroes', {}).get(hero)
            if not h or not h.get('observations'): return
            offers = h.setdefault('offers', {})
            for iid in item_ids:
                o = offers.setdefault(iid, {'count': 0}); o['count'] = int(o.get('count', 0)) + 1; o['last_seen'] = now
            h['last_seen'] = now
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix('.tmp'); tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            os.replace(tmp, self.path)
