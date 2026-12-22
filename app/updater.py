"""Самообновление «Балагана безумия» через публичные релизы GitHub.

Кнопка в окне проверяет update.json из последнего релиза. Если версия новее,
скачивает архив, сверяет SHA-256, распаковывает его во временную папку и запускает
небольшой PowerShell-помощник. Помощник ждёт закрытия старого окна, заменяет файлы
установленной папки и снова открывает приложение.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

APP_VERSION = '3.2.12'
UPDATE_MANIFEST_URL = 'https://github.com/JacobsMK/CarnivalAssistant/releases/latest/download/update.json'
UPDATE_HOST_PREFIX = 'https://github.com/JacobsMK/CarnivalAssistant/releases/'
LOCAL = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / 'CarnivalAssistant'
UPDATE_DIR = LOCAL / 'update'
_UPDATE_LOCK = threading.RLock()
_PROGRESS_LOCK = threading.Lock()
_PROGRESS = {'active': False, 'version': '', 'downloaded': 0, 'total': 0, 'percent': 0}


class UpdateError(Exception):
    pass


def _progress_begin(version: str, total: int = 0):
    global _PROGRESS
    with _PROGRESS_LOCK:
        _PROGRESS = {'active': True, 'version': version, 'downloaded': 0, 'total': max(0, int(total or 0)), 'percent': 0}


def _progress_add(count: int):
    with _PROGRESS_LOCK:
        if not _PROGRESS.get('active'):
            return
        _PROGRESS['downloaded'] += max(0, int(count or 0))
        total = _PROGRESS.get('total') or 0
        if total > 0:
            _PROGRESS['percent'] = max(0, min(100, int(_PROGRESS['downloaded'] * 100 / total)))


def _progress_end():
    with _PROGRESS_LOCK:
        _PROGRESS['active'] = False
        if _PROGRESS.get('total') and _PROGRESS.get('percent', 0) >= 98:
            _PROGRESS['percent'] = 100


def get_update_progress() -> dict:
    with _PROGRESS_LOCK:
        return dict(_PROGRESS)


def _pending_path() -> Path:
    return UPDATE_DIR / 'pending.json'


def _atomic_json(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')
    os.replace(tmp, path)


def _update_path(rel) -> Path | None:
    if not rel:
        return None
    try:
        base = UPDATE_DIR.resolve()
        target = (UPDATE_DIR / str(rel)).resolve()
        target.relative_to(base)
        return target
    except Exception:
        return None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _read_pending() -> dict | None:
    try:
        data = json.loads(_pending_path().read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _drop_staged(meta: dict | None = None):
    """Удаляет только относящиеся к pending файлы внутри UPDATE_DIR."""
    if meta is None:
        meta = _read_pending()
    try:
        _pending_path().unlink(missing_ok=True)
    except Exception:
        pass
    if not isinstance(meta, dict):
        return
    for key in ('archive', 'payload'):
        target = _update_path(meta.get(key))
        if not target:
            continue
        try:
            if target.is_dir():
                shutil.rmtree(target, ignore_errors=True)
            elif target.exists():
                target.unlink()
        except Exception:
            pass


def staged_update() -> dict | None:
    """Возвращает только целое, актуальное и уже распакованное обновление."""
    pending = _pending_path()
    if not pending.is_file():
        return None
    meta = _read_pending()
    ok = False
    try:
        if not isinstance(meta, dict):
            raise UpdateError('Повреждены данные подготовленного обновления.')
        ver = str(meta.get('version') or '')
        if not is_newer(ver):
            raise UpdateError('Подготовленное обновление устарело.')
        sha = str(meta.get('sha256') or '').lower()
        if not re.fullmatch(r'[0-9a-f]{64}', sha):
            raise UpdateError('Нет контрольной суммы подготовленного обновления.')
        archive = _update_path(meta.get('archive'))
        payload = _update_path(meta.get('payload'))
        if not archive or not archive.is_file() or not payload or not payload.is_dir():
            raise UpdateError('Файлы подготовленного обновления не найдены.')
        size = int(meta.get('size') or 0)
        if size > 0 and archive.stat().st_size != size:
            raise UpdateError('Размер подготовленного архива не совпал.')
        if _sha256_file(archive) != sha:
            raise UpdateError('Подготовленный архив повреждён.')
        if not (payload / 'CarnivalAssistant.exe').is_file() or not (payload / '_internal' / 'app' / 'index.html').is_file():
            raise UpdateError('В подготовленном обновлении нет программы.')
        ok = True
        return {'ok': True, 'staged': True, 'ready': True, 'version': ver, 'latest': ver,
                'current': APP_VERSION, 'sha256': sha, 'size': archive.stat().st_size,
                'downloaded_at': meta.get('downloaded_at'), 'deferred_at': meta.get('deferred_at')}
    except Exception:
        ok = False
        return None
    finally:
        if not ok:
            _drop_staged(meta if isinstance(meta, dict) else None)


def get_staged_update() -> dict:
    staged = staged_update()
    if staged:
        return staged
    return {'ok': True, 'staged': False, 'ready': False, 'current': APP_VERSION}


def defer_update(version: str | None = None) -> dict:
    with _UPDATE_LOCK:
        staged = staged_update()
        if not staged or (version and str(version) != staged['version']):
            return {'ok': False, 'staged': False, 'message': 'Подготовленное обновление не найдено.'}
        meta = _read_pending() or {}
        meta['deferred_at'] = int(time.time())
        _atomic_json(_pending_path(), meta)
        return {'ok': True, 'staged': True, 'version': staged['version']}


def version_tuple(value: str):
    nums = re.findall(r'\d+', str(value or ''))
    if not nums:
        raise UpdateError('В файле обновления не указана версия.')
    return tuple(int(x) for x in nums[:4]) + (0,) * max(0, 4 - len(nums))


def is_newer(latest: str, current: str | None = None) -> bool:
    if current is None: current = APP_VERSION
    return version_tuple(latest) > version_tuple(current)


def fetch_manifest(timeout: int = 12) -> dict:
    # GitHub's latest/download redirect is cached at the CDN for a few minutes.
    # A unique query keeps new releases visible immediately.
    manifest_url = UPDATE_MANIFEST_URL + ('&' if '?' in UPDATE_MANIFEST_URL else '?') + 't=' + str(int(time.time() * 1000))
    req = urllib.request.Request(
        manifest_url,
        headers={'User-Agent': 'CarnivalAssistant/' + APP_VERSION, 'Accept': 'application/json', 'Cache-Control': 'no-cache'},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read(300_000)
    except Exception as e:
        raise UpdateError('Не удалось связаться с сервером обновлений. Проверь подключение к интернету и повтори.') from e
    try:
        data = json.loads(raw.decode('utf-8-sig'))
    except Exception as e:
        raise UpdateError('Сервер обновлений вернул повреждённые данные.') from e
    if not isinstance(data, dict) or not data.get('version'):
        raise UpdateError('В ответе сервера обновлений нет версии.')
    version_tuple(data['version'])
    return data


def check_for_update() -> dict:
    data = fetch_manifest()
    staged = staged_update()
    latest = str(data.get('version'))
    return {
        'ok': True,
        'current': APP_VERSION,
        'latest': latest,
        'update_available': is_newer(latest, APP_VERSION),
        'notes': str(data.get('notes') or ''),
        'published': str(data.get('published') or ''),
        'staged': bool(staged), 'ready': bool(staged),
        'staged_version': staged['version'] if staged else '',
    }


def _download(url: str, dest: Path, max_bytes: int = 400 * 1024 * 1024, progress=None) -> None:
    if not str(url).startswith(UPDATE_HOST_PREFIX):
        raise UpdateError('Ссылка на обновление не относится к каналу приложения.')
    req = urllib.request.Request(url, headers={'User-Agent': 'CarnivalAssistant/' + APP_VERSION})
    try:
        with urllib.request.urlopen(req, timeout=35) as r, dest.open('wb') as f:
            total = 0
            while True:
                chunk = r.read(256 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise UpdateError('Архив обновления слишком большой.')
                f.write(chunk)
                if progress:
                    progress(len(chunk))
    except UpdateError:
        raise
    except Exception as e:
        raise UpdateError('Не удалось скачать обновление. Проверь интернет и повтори.') from e


def _download_range(url: str, start: int, end: int, dest: Path, progress=None) -> None:
    req = urllib.request.Request(url, headers={'User-Agent': 'CarnivalAssistant/' + APP_VERSION, 'Range': f'bytes={start}-{end}'})
    expected = end - start + 1
    try:
        with urllib.request.urlopen(req, timeout=90) as r, dest.open('wb') as f:
            got = 0
            while True:
                chunk = r.read(128 * 1024)
                if not chunk: break
                got += len(chunk)
                if got > expected: raise UpdateError('Сервер вернул лишние данные.')
                f.write(chunk)
                if progress:
                    progress(len(chunk))
        if got != expected:
            raise UpdateError('Загрузка оборвалась. Попробуй ещё раз.')
    except UpdateError:
        raise
    except Exception as e:
        raise UpdateError('Загрузка оборвалась. Попробуй ещё раз.') from e


def _download_parallel(url: str, dest: Path, size: int, workers: int = 6, progress=None) -> None:
    """GitHub отдаёт большие релизы одной медленной лентой; шесть диапазонов идут параллельно."""
    if size <= 0 or size > 400 * 1024 * 1024:
        raise UpdateError('Неверный размер архива обновления.')
    parts_dir = UPDATE_DIR / 'parts'
    if parts_dir.exists(): shutil.rmtree(parts_dir, ignore_errors=True)
    parts_dir.mkdir(parents=True, exist_ok=True)
    chunk = math.ceil(size / workers)
    jobs = []
    for i in range(workers):
        start = i * chunk; end = min(size - 1, start + chunk - 1)
        if start > end: break
        jobs.append((i, start, end, parts_dir / f'part-{i}'))
    try:
        def part_progress(n):
            if progress:
                progress(n)
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(_download_range, url, start, end, part, part_progress) for _, start, end, part in jobs]
            for fut in futures: fut.result()
        with dest.open('wb') as out:
            for _, _, _, part in jobs:
                with part.open('rb') as f: shutil.copyfileobj(f, out, 1024 * 1024)
    finally:
        shutil.rmtree(parts_dir, ignore_errors=True)


def _safe_extract(zip_path: Path, dest: Path) -> Path:
    dest.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path) as z:
        for name in z.namelist():
            p = Path(name)
            if p.is_absolute() or '..' in p.parts:
                raise UpdateError('Архив обновления содержит недопустимый путь.')
        bad = z.testzip()
        if bad:
            raise UpdateError('Архив обновления повреждён.')
        z.extractall(dest)
    payload = dest / 'CarnivalAssistant'
    if not (payload / 'CarnivalAssistant.exe').is_file() or not (payload / '_internal' / 'app' / 'index.html').is_file():
        raise UpdateError('В архиве нет программы «Балаган безумия».')
    return payload


def download_and_stage(manifest: dict) -> Path:
    ver = str(manifest.get('version') or '')
    if not is_newer(ver):
        raise UpdateError('У тебя уже установлена последняя версия.')
    url = str(manifest.get('url') or '')
    expected = str(manifest.get('sha256') or '').lower()
    if not re.fullmatch(r'[0-9a-f]{64}', expected):
        raise UpdateError('В описании обновления нет контрольной суммы.')
    expected_size = int(manifest.get('size') or 0)
    with _UPDATE_LOCK:
        UPDATE_DIR.mkdir(parents=True, exist_ok=True)
        archive = UPDATE_DIR / 'CarnivalAssistant_Windows.zip'
        part = UPDATE_DIR / 'CarnivalAssistant_Windows.zip.part'
        staging = UPDATE_DIR / ('staging-' + ver)
        try:
            part.unlink(missing_ok=True)
        except Exception:
            pass
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        _progress_begin(ver, expected_size)
        try:
            if expected_size > 0:
                _download_parallel(url, part, expected_size, progress=_progress_add)
                if part.stat().st_size != expected_size:
                    raise UpdateError('Размер скачанного архива не совпал. Попробуй ещё раз.')
            else:
                _download(url, part, progress=_progress_add)
            if _sha256_file(part) != expected:
                raise UpdateError('Скачанный файл не совпал с ожидаемым. Попробуй обновление ещё раз.')
            payload = _safe_extract(part, staging)
            os.replace(part, archive)
            meta = {
                'version': ver, 'sha256': expected, 'size': archive.stat().st_size, 'url': url,
                'archive': archive.name, 'payload': payload.relative_to(UPDATE_DIR).as_posix(),
                'downloaded_at': int(time.time()), 'deferred_at': None,
            }
            _atomic_json(_pending_path(), meta)
            return payload
        except Exception:
            try:
                part.unlink(missing_ok=True)
            except Exception:
                pass
            try:
                if staging.exists():
                    shutil.rmtree(staging, ignore_errors=True)
            except Exception:
                pass
            old = _read_pending()
            if isinstance(old, dict) and str(old.get('version') or '') == ver:
                _drop_staged(old)
            raise
        finally:
            _progress_end()


def download_update() -> dict:
    """Фоновая загрузка: готовит обновление, но ничего не устанавливает."""
    with _UPDATE_LOCK:
        try:
            manifest = fetch_manifest()
            latest = str(manifest.get('version') or '')
            if not is_newer(latest):
                staged = staged_update()
                if staged:
                    return staged
                return {'ok': False, 'up_to_date': True, 'current': APP_VERSION, 'latest': latest,
                        'message': 'У тебя уже установлена последняя версия.'}
            staged = staged_update()
            if staged and staged['version'] == latest:
                return staged
            if staged:
                _drop_staged()
            download_and_stage(manifest)
            ready = staged_update()
            if not ready:
                raise UpdateError('Не удалось подготовить обновление. Попробуй ещё раз.')
            return ready
        except UpdateError as e:
            return {'ok': False, 'message': str(e)}


_HELPER = r'''param([int]$OldPid,[string]$Source,[string]$Target,[string]$Exe,[string]$LogPath)
$ErrorActionPreference = 'Stop'
function Note([string]$Text) { try { Add-Content -LiteralPath $LogPath -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $Text) -Encoding UTF8 } catch {} }
try {
  Note "waiting for old process $OldPid"
  $p = Get-Process -Id $OldPid -ErrorAction SilentlyContinue
  if ($p) { [void]$p.WaitForExit(30000) }
  Start-Sleep -Milliseconds 500
  $rc = 1
  for ($i = 0; $i -lt 8; $i++) {
    & robocopy $Source $Target /MIR /R:2 /W:350 /NFL /NDL /NJH /NJS /NP | Out-Null
    $rc = $LASTEXITCODE
    if ($rc -lt 8) { break }
    Start-Sleep -Milliseconds 700
  }
  if ($rc -ge 8) { Note "robocopy failed $rc"; exit 1 }
  Note "files updated from $Source"
  Start-Process -FilePath (Join-Path $Target $Exe) -WorkingDirectory $Target
  Note "new version started"
  Start-Sleep -Seconds 3
  try { Remove-Item -LiteralPath $Source -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  exit 0
} catch {
  Note ("update failed: " + $_.Exception.Message)
  exit 1
}
'''


def launch_installer(payload: Path, target: Path | None = None, exe_name: str = 'CarnivalAssistant.exe', old_pid: int | None = None) -> Path:
    if target is None:
        target = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else Path(__file__).resolve().parent.parent
    target = target.resolve()
    if not (payload / exe_name).is_file():
        raise UpdateError('В подготовленном обновлении нет запускаемого файла.')
    UPDATE_DIR.mkdir(parents=True, exist_ok=True)
    script = UPDATE_DIR / 'apply_update.ps1'
    script.write_text(_HELPER, encoding='utf-8-sig')
    log_path = UPDATE_DIR / 'install.log'
    args = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
            '-File', str(script), '-OldPid', str(old_pid or os.getpid()), '-Source', str(payload), '-Target', str(target),
            '-Exe', exe_name, '-LogPath', str(log_path)]
    flags = getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0) | getattr(subprocess, 'CREATE_NO_WINDOW', 0)
    subprocess.Popen(args, close_fds=True, creationflags=flags)
    return log_path


def install_latest(wait_pid: int | None = None) -> dict:
    manifest = fetch_manifest()
    if not is_newer(str(manifest.get('version'))):
        return {'ok': False, 'message': 'У тебя уже установлена последняя версия.', 'current': APP_VERSION, 'latest': str(manifest.get('version'))}
    payload = download_and_stage(manifest)
    launch_installer(payload, old_pid=wait_pid or os.getpid())
    return {'ok': True, 'message': 'Обновление загружено. Приложение перезапускается…', 'version': str(manifest.get('version'))}


def install_staged(wait_pid: int | None = None) -> dict:
    """Запускает штатный установщик только для заранее загруженного целого архива."""
    with _UPDATE_LOCK:
        staged = staged_update()
        if not staged:
            return {'ok': False, 'invalid': True, 'message': 'Обновление ещё не загружено. Проверь его ещё раз.'}
        payload = _update_path((_read_pending() or {}).get('payload'))
        if not payload or not payload.is_dir():
            _drop_staged()
            return {'ok': False, 'invalid': True, 'message': 'Подготовленное обновление повреждено. Загрузи его ещё раз.'}
        try:
            launch_installer(payload, old_pid=wait_pid or os.getpid())
        except UpdateError as e:
            return {'ok': False, 'message': str(e)}
        return {'ok': True, 'message': 'Обновление установлено. Перезапускаю…', 'version': staged['version']}


if __name__ == '__main__':
    try:
        print(json.dumps(check_for_update(), ensure_ascii=False, indent=1))
    except UpdateError as e:
        print('ERROR', e)
        raise SystemExit(1)
