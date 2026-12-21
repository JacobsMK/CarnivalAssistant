"""Quiet, read-only recognition of the six active inventory slots in Dota 2.

The game's own HUD icon textures are used as templates. We only capture the Dota 2
window when it is the foreground process, and nothing is ever written to disk or sent
over the network. Items in the backpack are deliberately not treated as ready-to-use
components. GSI, when connected, supplies an exact inventory instead.
"""
from __future__ import annotations
import io
import json
import os
import shutil
import subprocess
from pathlib import Path
import numpy as np
import cv2
from PIL import Image


class ScreenDetector:
    # Calibrated on the 2560×1440 HUD (Dota UI scale 100%). The HUD scales with height.
    BASE_W, BASE_H = 88, 64
    SCALE_REF = 0.925

    def __init__(self, assets_dir: Path):
        self.assets_dir = Path(assets_dir)
        self.slug_to_id = json.loads((self.assets_dir / 'screen_map.json').read_text(encoding='utf-8'))
        self._raw = {}
        for slug in self.slug_to_id:
            p = self.assets_dir / 'items' / (slug + '.png')
            try:
                im = Image.open(p).convert('RGBA')
            except Exception:
                continue
            # Source textures have opaque artwork. If an icon ever has transparency,
            # put it over the same dark tone as the inventory cells.
            if im.getchannel('A').getextrema() != (255, 255):
                bg = Image.new('RGBA', im.size, (22, 17, 31, 255)); bg.alpha_composite(im); im = bg
            arr = np.array(im.convert('RGB'))[:, :, ::-1]
            self._raw[slug] = arr
        self._cache = {}
        self.last_diagnostics = {}
        try:
            self.hero_lookup = json.loads((self.assets_dir / 'hero_names.json').read_text(encoding='utf-8'))
        except Exception:
            self.hero_lookup = {}
        # Названия товаров магазина для OCR-сопоставления с каталогом.
        self.shop_lookup = []
        try:
            catalog = json.loads((self.assets_dir.parent / 'data' / 'catalog.json').read_text(encoding='utf-8'))
            for iid, it in catalog.get('items', {}).items():
                nm = str(it.get('name') or '')
                key = ''.join(ch for ch in nm.upper() if 'A' <= ch <= 'Z' or '0' <= ch <= '9')
                if len(key) >= 5:
                    self.shop_lookup.append((key, iid, nm))
        except Exception:
            self.shop_lookup = []
        # The game shows the local/spectated hero name above the portrait. OCR of that
        # small gold caption lets the UI filter hero-specific relics without restarting Dota.
        candidates = [os.environ.get('TESSERACT_EXE'), shutil.which('tesseract'),
                      r'C:\Program Files\Tesseract-OCR\tesseract.exe',
                      r'C:\Program Files (x86)\Tesseract-OCR\tesseract.exe']
        self.tesseract = next((p for p in candidates if p and Path(p).exists()), None)

    @staticmethod
    def _edit_distance(a, b):
        if a == b: return 0
        if abs(len(a) - len(b)) > 4: return 99
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i]
            for j, cb in enumerate(b, 1):
                cur.append(min(cur[-1] + 1, prev[j] + 1, prev[j-1] + (ca != cb)))
            prev = cur
        return prev[-1]

    def match_hero_text(self, text):
        raw = str(text or '')
        key = ''.join(ch for ch in raw.upper() if 'A' <= ch <= 'Z')
        if len(key) < 2 or not self.hero_lookup: return None
        aliases = {'BEXANDBOGG': 'BEXBOGG', 'BEXBOG': 'BEXBOGG'}
        key = aliases.get(key, key)
        if key in self.hero_lookup: return self.hero_lookup[key]
        # The caption may have a stray HUD glyph before/after the name.
        for known in sorted(self.hero_lookup, key=len, reverse=True):
            if len(known) >= 4 and known in key:
                return self.hero_lookup[known]
        best, best_d = None, 99
        for known, display in self.hero_lookup.items():
            d = self._edit_distance(key, known)
            if d < best_d: best, best_d = display, d
            # Иногда слева/справа OCR цепляет украшение HUD. Ищем имя окном
            # примерно нужной длины и допускаем одну-две ошибки распознавания.
            if abs(len(key) - len(known)) <= 8:
                window_best = 99
                for wlen in range(max(2, len(known) - 1), len(known) + 2):
                    for i in range(0, max(0, len(key) - wlen + 1)):
                        window_best = min(window_best, self._edit_distance(key[i:i+wlen], known))
                if window_best < best_d: best, best_d = display, window_best
        limit = 1 if len(key) <= 3 else 2 if len(key) <= 9 else 3
        return best if best_d <= limit else None

    def match_shop_text(self, text):
        """Найти в OCR-строке названия товаров магазина (допускаются мелкие ошибки букв)."""
        key = ''.join(ch for ch in str(text or '').upper() if 'A' <= ch <= 'Z' or '0' <= ch <= '9')
        if len(key) < 4 or not self.shop_lookup: return []
        found = []
        for known, iid, name in self.shop_lookup:
            ld = len(known)
            if known in key:
                found.append((0, key.index(known), ld, iid, name)); continue
            if ld - 1 > len(key): continue
            best_d, best_i = 99, 0
            for wlen in (ld - 1, ld, ld + 1):
                if wlen <= 0: continue
                for i in range(0, len(key) - wlen + 1):
                    d = self._edit_distance(key[i:i+wlen], known)
                    if d < best_d: best_d, best_i = d, i
            limit = 1 if ld <= 7 else 2 if ld <= 14 else 3
            if best_d <= limit:
                found.append((best_d, best_i, ld, iid, name))
        # На одной плашке магазина обычно четыре товара. Берём лучшие не
        # пересекающиеся совпадения, затем возвращаем их слева направо.
        chosen, spans = [], []
        for d, pos, ld, iid, name in sorted(found, key=lambda x: (x[0], -x[2], x[1])):
            if len(chosen) >= 4: break
            a, b = pos, pos + ld
            if any(not (b <= x or a >= y) for x, y in spans): continue
            spans.append((a, b)); chosen.append((pos, d, iid, name))
        return [(iid, name, d) for pos, d, iid, name in sorted(chosen)]

    def detect_shop_offers(self, frame_bgr: np.ndarray):
        """Четыре верхние плашки магазина: названия предложенных предметов."""
        if not self.tesseract or not self.shop_lookup: return []
        h, w = frame_bgr.shape[:2]
        if h < 800 or w < 1200: return []
        x0, x1 = int(w * .08), int(w * .79)
        y0, y1 = int(h * .075), int(h * .16)
        # На тёмно-фиолетовой плашке белые буквы лучше всего видны в синем канале.
        channel = np.ascontiguousarray(frame_bgr[y0:y1, x0:x1, 0])
        img = Image.fromarray(channel, mode='L')
        buf = io.BytesIO(); img.save(buf, format='PNG')
        cmd = [self.tesseract, 'stdin', 'stdout', '--psm', '6', '-l', 'eng', '-c', 'preserve_interword_spaces=1']
        try:
            r = subprocess.run(cmd, input=buf.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               timeout=7, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            if r.returncode != 0: return []
            offers = self.match_shop_text(r.stdout.decode('utf-8', 'replace'))
            return offers if len(offers) >= 2 else []
        except Exception:
            return []

    def detect_hero(self, frame_bgr: np.ndarray):
        """Read the hero caption above the bottom-left HUD portrait (e.g. CRYSTAL MAIDEN)."""
        if not self.tesseract or not self.hero_lookup:
            return None
        h, w = frame_bgr.shape[:2]
        if h < 600 or w < 900: return None
        # Tight crop around the gold caption; excludes the portrait arrow on the left
        # and ability/item icons on the right where possible.
        x0, x1 = int(w * .30), int(w * .42)
        y0, y1 = int(h * .845), int(h * .867)
        rgb = cv2.cvtColor(frame_bgr[y0:y1, x0:x1], cv2.COLOR_BGR2RGB)
        img = Image.fromarray(rgb)
        scale = max(2, min(4, int(round(2.0 * 1440 / h))))
        img = img.resize((img.width * scale, img.height * scale), Image.Resampling.LANCZOS)
        buf = io.BytesIO(); img.save(buf, format='PNG')
        try:
            # На ярком фоне портрета один режим иногда теряет строку; пробуем
            # несколько разбиений, пока имя не совпадёт с ростера.
            for psm in ('7', '6', '11'):
                cmd = [self.tesseract, 'stdin', 'stdout', '--psm', psm, '-l', 'eng', '-c', 'preserve_interword_spaces=1',
                       '-c', "tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZ&'"]
                r = subprocess.run(cmd, input=buf.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   timeout=8, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                if r.returncode != 0: continue
                found = self.match_hero_text(r.stdout.decode('utf-8', 'replace').strip())
                if found: return found
            return None
        except Exception:
            return None

    def _templates_for_height(self, height: int):
        key = int(height)
        if key in self._cache:
            return self._cache[key]
        f = height / 1440.0
        tw, th = max(24, round(self.BASE_W * self.SCALE_REF * f)), max(18, round(self.BASE_H * self.SCALE_REF * f))
        templates, ids = [], []
        for slug, raw in self._raw.items():
            t = cv2.resize(raw, (tw, th), interpolation=cv2.INTER_AREA)
            templates.append(t); ids.append(self.slug_to_id[slug])
        self._cache[key] = (np.stack(templates), ids, tw, th)
        return self._cache[key]

    def detect(self, frame_bgr: np.ndarray, threshold: float = 0.67):
        """Return {item_id: count} for the active six-cell inventory area."""
        h, w = frame_bgr.shape[:2]
        if h < 600 or w < 900:
            return {}
        templates, ids, tw, th = self._templates_for_height(h)
        # Active inventory grid: bottom HUD, right of the ability panel. Wide enough
        # for the slight horizontal shift between different heroes' HUD layouts.
        x0, x1 = int(w * 0.55), int(w * 0.745)
        y0, y1 = int(h * 0.855), h
        roi = frame_bgr[y0:y1, x0:x1]
        if roi.shape[0] < th or roi.shape[1] < tw:
            return {}
        dets = []
        for i, t in enumerate(templates):
            r = cv2.matchTemplate(roi, t, cv2.TM_CCOEFF_NORMED)
            _, mx, _, loc = cv2.minMaxLoc(r)
            if mx >= threshold:
                dets.append((float(mx), ids[i], int(loc[0] + x0), int(loc[1] + y0)))
        # The six active cells always sit on a rigid 3×2 grid anchored to the bottom
        # HUD. Filter out chance correlations elsewhere in the crop (e.g. an item
        # that happens to look like a consumable sitting near the hero panel).
        f = h / 1440.0
        top_y, bottom_y = h - 182.0 * f, h - 118.0 * f
        dx, dy, tol = 88.5 * f, 64.0 * f, 4.2 * f
        strong = [(x, y, s) for s, iid, x, y in dets if s >= 0.72]
        candidates = {}
        for x, y, s in strong:
            if min(abs(y - top_y), abs(y - bottom_y)) > tol:
                continue
            for k in range(3):
                gx = x - k * dx
                if w * 0.535 <= gx <= w * 0.665:
                    key = round(gx * 2) / 2
                    candidates[key] = candidates.get(key, 0.0) + s
        if not candidates:
            self.last_diagnostics = {'scores': {}, 'boxes': [], 'reason': 'inventory grid not found'}
            return {}
        # A single strong hit gives three equally-shifted candidate grids. The HUD's
        # inventory block normally starts just right of screen centre (≈0.59 W).
        best_score, best_origin = -1.0, None
        prior = w * 0.588
        for gx, sc in candidates.items():
            align = 0.0
            for x, y, s in strong:
                iy = round((y - top_y) / dy)
                ix = round((x - gx) / dx)
                if iy in (0, 1) and ix in (0, 1, 2) and abs(gx + ix * dx - x) <= tol and abs((top_y if iy == 0 else bottom_y) - y) <= tol:
                    align += s
            # tiny tie-breaker only matters for one-hit columns
            value = align - abs(gx - prior) * 0.00001
            if value > best_score:
                best_score, best_origin = value, gx
        if best_origin is None:
            return {}
        # One real slot → one item. Suppress alternate templates hitting the same slot.
        dets.sort(reverse=True)
        accepted = []
        min_dist = int(43 * h / 1440.0)
        for score, iid, x, y in dets:
            iy = round((y - top_y) / dy)
            ix = round((x - best_origin) / dx)
            if iy not in (0, 1) or ix not in (0, 1, 2):
                continue
            if abs((top_y if iy == 0 else bottom_y) - y) > tol or abs(best_origin + ix * dx - x) > tol:
                continue
            if all(abs(x - ax) > min_dist or abs(y - ay) > min_dist for _, ax, ay, _ in accepted):
                accepted.append((iid, x, y, score))
        # While an item is cooling down the HUD dims its art and draws a large
        # countdown number in the middle, so the normal whole-icon correlation drops
        # below the threshold. For an unmatched, clearly non-empty cell, compare it
        # with all templates again and accept a strong best colour match.
        covered = {(round((y - top_y) / dy), round((x - best_origin) / dx)) for _, x, y, _ in accepted}
        missing_cells = [(iy, ix) for iy in (0, 1) for ix in (0, 1, 2) if (iy, ix) not in covered]
        if missing_cells:
            for iy, ix in missing_cells:
                gx, gy = int(round(best_origin + ix * dx)), int(round(top_y if iy == 0 else bottom_y))
                if gx < 0 or gy < 0 or gx + tw > w or gy + th > h: continue
                cell = frame_bgr[gy:gy + th, gx:gx + tw]
                gray_cell = cv2.cvtColor(cell, cv2.COLOR_BGR2GRAY)
                # Empty inventory cells are almost uniform dark panels (std ~ 19 at
                # 1080p). Real art, even under a cooldown veil, is much richer.
                if float(gray_cell.std()) < 27.0: continue
                best = (-1.0, None)
                for t, iid in zip(templates, ids):
                    raw_score = float(cv2.matchTemplate(cell, t, cv2.TM_CCOEFF_NORMED)[0, 0])
                    if raw_score > best[0]: best = (raw_score, iid)
                if best[1] is not None and best[0] >= 0.53:
                    accepted.append((best[1], gx, gy, best[0]))
        counts = {}
        for iid, x, y, score in accepted:
            counts[iid] = counts.get(iid, 0) + 1
        # Coloured hex sockets at the bottom-left of each icon show which augments
        # are attached. The HUD uses three fixed positions; an empty socket is dark.
        affixes = {}
        for iid, x, y, score in accepted:
            marks = self._affix_marks(frame_bgr, x, y, tw, th)
            if marks:
                affixes.setdefault(iid, []).extend({'slot': slot, 'color': color} for slot, color in marks)
        self.last_diagnostics = {'scores': {iid: round(score, 3) for iid, x, y, score in accepted}, 'boxes': [(iid, x, y) for iid, x, y, _ in accepted], 'origin': best_origin, 'affixes': affixes}
        return counts

    @staticmethod
    def _classify_affix_rgb(rgb):
        r, g, b = [int(v) for v in rgb]
        hi, lo = max(r, g, b), min(r, g, b)
        if hi < 185 or hi - lo < 80:
            return None
        if r >= 185 and b >= 185 and g <= 90: return 'rare'        # magenta
        if g >= 185 and g > r * 2.2 and g > b * 2.2: return 'common'  # bright green
        if b >= 185 and b > r * 2.2 and 55 <= g <= 215 and b > g * 1.15: return 'uncommon'  # blue
        if r >= 215 and g >= 215 and b <= 105: return 'ancient'       # чистый жёлтый
        if r >= 185 and g >= 105 and b <= 100 and r > b * 2.2: return 'legendary'  # оранжевый
        if r >= 185 and g <= 95 and b <= 100 and r > max(g, b) * 2.2: return 'eldritch'  # red curse
        return None

    def _affix_marks(self, frame_bgr, x, y, tw, th):
        # На предмете до шести примочек. Они стоят двумя столбцами по три
        # (шахматный «ульей») в левом нижнем углу значка. Координаты даны
        # относительно шаблона 81×59 при высоте кадра 1440.
        slots = [(.1086, .8644), (.2198, .7797), (.1086, .6898),
                 (.2198, .6068), (.1086, .5254), (.2198, .4407)]
        h, w = frame_bgr.shape[:2]
        s = tw / 81.0
        radius = max(5, int(round(7 * s)))
        marks = []
        for slot, (fx, fy) in enumerate(slots):
            cx, cy = x + int(round(fx * tw)), y + int(round(fy * th))
            if cx - radius < 0 or cy - radius < 0 or cx + radius >= w or cy + radius >= h:
                continue
            roi = frame_bgr[cy-radius:cy+radius+1, cx-radius:cx+radius+1]
            rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB)
            # Ищем именно маленькую цветную гекс-метку, а не похожий по цвету
            # блик на самой картинке предмета. У метки компактная форма,
            # ровная заливка, тёмная окантовка и центр около ожидаемой позиции.
            for color in ('common', 'uncommon', 'rare', 'legendary', 'ancient', 'eldritch'):
                mask = np.zeros(rgb.shape[:2], np.uint8)
                for py, px in np.argwhere(np.ones(rgb.shape[:2], bool)):
                    if self._classify_affix_rgb(rgb[py, px]) == color: mask[py, px] = 255
                if not mask.any(): continue
                n, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, 8)
                best = None
                for i in range(1, n):
                    bx, by, bw, bh, area = [int(v) for v in stats[i]]
                    # Обрезанный краем ROI компонент не может быть целой меткой.
                    if bx == 0 or by == 0 or bx + bw >= mask.shape[1] or by + bh >= mask.shape[0]: continue
                    if not (max(5, round(9 * s)) <= area <= round(105 * s * s)): continue
                    if not (max(3, round(4 * s)) <= bw <= max(8, round(11 * s)) and max(3, round(4 * s)) <= bh <= max(8, round(12 * s))): continue
                    if max(bw, bh) > min(bw, bh) * 1.9: continue
                    fill = area / float(bw * bh)
                    if not (.45 <= fill <= .97): continue
                    d = ((centroids[i][0] - radius) ** 2 + (centroids[i][1] - radius) ** 2) ** .5
                    if d > max(1.6, 2.0 * s): continue
                    score = d + abs(area - 30 * s * s) * .01
                    if best is None or score < best[0]: best = (score, color)
                if best:
                    marks.append((slot, color)); break
        return marks

    @staticmethod
    def roi_signature(frame_bgr: np.ndarray):
        h, w = frame_bgr.shape[:2]
        x0, x1 = int(w * 0.55), int(w * 0.745)
        y0, y1 = int(h * 0.855), h
        roi = frame_bgr[y0:y1, x0:x1]
        g = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
        return cv2.resize(g, (g.shape[1] // 2, g.shape[0] // 2), interpolation=cv2.INTER_AREA)

    @staticmethod
    def roi_changed(prev, cur, threshold: float = 0.018):
        if prev is None or cur is None or prev.shape != cur.shape:
            return True
        diff = cv2.absdiff(prev, cur)
        return float(np.count_nonzero(diff > 20)) / diff.size > threshold
