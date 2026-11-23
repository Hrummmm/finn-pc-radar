import fs from 'node:fs';
import path from 'node:path';

// Состояние дедупликации кресел. Старый data/seen.json (по ПК) сознательно
// НЕ используем и НЕ трогаем — он лежит в репо как исторический артефакт.
const STATE_PATH = path.resolve(process.cwd(), 'data', 'seen_chairs.json');

function emptyState() {
  return { version: 1, items: {} };
}

export function loadState() {
  let raw;
  try {
    raw = fs.readFileSync(STATE_PATH, 'utf8');
  } catch {
    return emptyState(); // файла нет — стартуем с чистого состояния
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      // валидация записей: отбрасываем битые, чтобы не ломать classify/prune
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
      if (dropped > 0) {
        console.warn(`seen_chairs.json: отброшено ${dropped} битых записей (некорректная структура)`);
      }
      return { version: 1, items };
    }
    throw new Error('неожиданная структура JSON');
  } catch (err) {
    // битый файл — бэкап и пересоздание, а не крах прогона
    const backup = `${STATE_PATH}.corrupt-${Date.now()}`;
    try {
      fs.renameSync(STATE_PATH, backup);
      console.warn(`seen_chairs.json битый (${err.message}) — сохранён бэкап ${backup}, стартуем с чистого состояния`);
    } catch {
      console.warn(`seen_chairs.json битый (${err.message}) — не удалось сделать бэкап, стартуем с чистого состояния`);
    }
    return emptyState();
  }
}

export function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const tmp = STATE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, STATE_PATH);
}

export function isKnown(state, finnCode) {
  return Object.prototype.hasOwnProperty.call(state.items, finnCode);
}

/**
 * Решение по дедупликации:
 *   UNKNOWN — новый лот;
 *   SKIP_SAME_PRICE — известен, цена не упала на порог;
 *   PRICE_DROP — известен, цена упала >= threshold.
 */
export function classify(state, finnCode, price, threshold) {
  const existing = state.items[finnCode];
  if (!existing) return { verdict: 'UNKNOWN', previousPrice: null };
  if (existing.price - price >= threshold) {
    return { verdict: 'PRICE_DROP', previousPrice: existing.price };
  }
  return { verdict: 'SKIP_SAME_PRICE', previousPrice: existing.price };
}

/** Зарегистрировать новый лот или обновить lastSeen/цену. */
export function register(state, finnCode, price, nowIso) {
  const existing = state.items[finnCode];
  if (existing) {
    existing.price = price;
    existing.lastSeen = nowIso;
  } else {
    state.items[finnCode] = { price, firstSeen: nowIso, lastSeen: nowIso };
  }
}

/** Удалить записи, у которых lastSeen старше maxAgeDays. Возвращает число удалённых. */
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
