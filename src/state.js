import fs from 'node:fs';
import path from 'node:path';

const CHAIR_STATE_PATH = path.resolve(process.cwd(), 'data', 'seen_chairs.json');

function emptyState() {
  return { version: 1, items: {} };
}

/**
 * Создать хранилище состояния для конкретного радара. У каждого радара свой
 * файл: исторические data/seen.json и data/seen_chairs.json не сбрасываются.
 */
export function createStateStore(statePath, label = path.basename(statePath)) {
  function loadState({ dryRun = false } = {}) {
    let raw;
    try {
      raw = fs.readFileSync(statePath, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`${label}: не удалось прочитать (${err.message}), стартуем с пустым состоянием`);
      return emptyState();
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.items || typeof parsed.items !== 'object' || Array.isArray(parsed.items)) {
        throw new Error('неожиданная структура JSON');
      }
      const items = {};
      let dropped = 0;
      for (const [code, rec] of Object.entries(parsed.items)) {
        const ok =
          rec &&
          typeof rec === 'object' &&
          (rec.price === null || Number.isFinite(rec.price)) &&
          typeof rec.firstSeen === 'string' &&
          typeof rec.lastSeen === 'string';
        if (ok) items[code] = rec;
        else dropped += 1;
      }
      if (dropped > 0) console.warn(`${label}: отброшено ${dropped} битых записей (некорректная структура)`);
      return { version: 1, items };
    } catch (err) {
      // Dry-run строго read-only: даже битый файл не переименовываем.
      if (dryRun) {
        console.warn(`${label} битый (${err.message}) — DRY_RUN: файл не изменён, используем пустое состояние в памяти`);
        return emptyState();
      }
      const backup = `${statePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(statePath, backup);
        console.warn(`${label} битый (${err.message}) — сохранён бэкап ${backup}, стартуем с чистого состояния`);
      } catch {
        console.warn(`${label} битый (${err.message}) — не удалось сделать бэкап, стартуем с чистого состояния`);
      }
      return emptyState();
    }
  }

  function saveState(state) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    const tmp = `${statePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, statePath);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }

  return { loadState, saveState, statePath };
}

const chairStore = createStateStore(CHAIR_STATE_PATH, 'seen_chairs.json');
export const loadState = chairStore.loadState;
export const saveState = chairStore.saveState;

export function isKnown(state, finnCode) {
  return Object.prototype.hasOwnProperty.call(state.items, finnCode);
}

/** UNKNOWN → NEW; известный лот → PRICE_DROP только при скидке >= threshold. */
export function classify(state, finnCode, price, threshold) {
  const existing = state.items[finnCode];
  if (!existing) return { verdict: 'UNKNOWN', previousPrice: null };
  if (Number.isFinite(existing.price) && Number.isFinite(price) && existing.price - price >= threshold) {
    return { verdict: 'PRICE_DROP', previousPrice: existing.price };
  }
  return { verdict: 'SKIP_SAME_PRICE', previousPrice: existing.price };
}

export function register(state, finnCode, price, nowIso) {
  const existing = state.items[finnCode];
  if (existing) {
    existing.price = price;
    existing.lastSeen = nowIso;
  } else {
    state.items[finnCode] = { price, firstSeen: nowIso, lastSeen: nowIso };
  }
}

export function prune(state, maxAgeDays, now = new Date()) {
  const cutoff = now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const [code, rec] of Object.entries(state.items)) {
    const t = Date.parse(rec.lastSeen);
    if (!Number.isFinite(t) || t < cutoff) {
      delete state.items[code];
      removed += 1;
    }
  }
  return removed;
}
