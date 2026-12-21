"""Публичный статус обновления статистики матчей (momdota2.ru/live-status.json).

Сетевой запрос делает Python-мост, чтобы не зависеть от CORS file://:
в ответе только публичные поля, кэш — в LOCALAPPDATA\\CarnivalAssistant.
"""
from __future__ import annotations

import json
import os
import threading
import time
import urllib.request
from pathlib import Path

from updater import APP_VERSION

LIVE_STATUS_URL = 'https://momdota2.ru/live-status.json'
LOCAL = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / 'CarnivalAssistant'
CACHE_PATH = LOCAL / 'live-status-cache.json'
CACHE_TTL = 55
_LOCK = threading.Lock()


def _cache_read() -> dict | None:
    try:
        data = json.loads(CACHE_PATH.read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _cache_write(data: dict):
    try:
        CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CACHE_PATH.with_name(CACHE_PATH.name + '.tmp')
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
        os.replace(tmp, CACHE_PATH)
    except Exception:
        pass


def _normalize(raw) -> dict:
    if not isinstance(raw, dict):
        raise ValueError('live-status: not an object')
    out = {'ok': True, 'source': 'momdota2.ru/live-status.json'}
    for key in ('updated_at', 'next_update_at', 'source'):
        if isinstance(raw.get(key), str):
            out[key] = raw[key][:120]
    for key in ('matches',):
        val = raw.get(key)
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError('live-status: bad matches')
        out[key] = max(0, int(val))
    if not out.get('next_update_at'):
        raise ValueError('live-status: missing next_update_at')
    out['fetched_at'] = int(time.time())
    return out


def get_live_status(force: bool = False) -> dict:
    with _LOCK:
        now = int(time.time())
        cached = _cache_read()
        if not force and cached and now - int(cached.get('fetched_at') or 0) < CACHE_TTL and cached.get('next_update_at'):
            cached.update({'ok': True, 'cached': True})
            return cached
        try:
            url = LIVE_STATUS_URL + '?t=' + str(int(time.time() * 1000))
            req = urllib.request.Request(url, headers={
                'User-Agent': 'CarnivalAssistant/' + APP_VERSION,
                'Accept': 'application/json', 'Cache-Control': 'no-cache',
            })
            with urllib.request.urlopen(req, timeout=6) as r:
                raw = r.read(200_000)
            result = _normalize(json.loads(raw.decode('utf-8-sig')))
            result['ok'] = True
            result['cached'] = False
            _cache_write(result)
            return result
        except Exception:
            return {'ok': False, 'offline': True, 'message': 'Не удалось получить расписание обновлений.'}
