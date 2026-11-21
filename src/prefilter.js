/**
 * Этап 3: жёсткий пре-фильтр ДО загрузки карточки.
 * Чистая функция: возвращает { pass, reason }.
 */
export function prefilter(lot, cfg) {
  const title = (lot.title || '').toLowerCase();
  const price = lot.price;

  // --- Статус / тип объявления ---
  if (/\bsolgt\b/.test(title)) return { pass: false, reason: 'STATUS_SOLGT' };
  if (/\breservert\b/.test(title)) return { pass: false, reason: 'STATUS_RESERVERT' };
  if (/ønskes kjøpt/.test(title)) return { pass: false, reason: 'STATUS_WANTED' };
  if (/\bbytte\b/.test(title)) return { pass: false, reason: 'EXCHANGE' };

  // --- Продажа только компонентов без ПК ---
  const partOnly =
    /bare|kun/.test(title) &&
    /graphics card|skjermkort|monitor|skjerm\b|kabinett|case/.test(title);
  const noBare = /(graphics card|skjermkort|monitor|skjerm\b|kabinett|case)/.test(title) &&
    !/(pc|datamaskin|stasjonær|gaming|stationær)/.test(title);
  if (partOnly || noBare) return { pass: false, reason: 'PARTS_ONLY' };

  // --- Явные 8 GB видеокарты при цене > 9000 ---
  if (price !== null && price > 9000) {
    const gpu8gb =
      /rtx\s?4060|rtx\s?5060|rtx\s?3050|3050\b|rx\s?6600|rx\s?7600|gtx\s?10\d\d|gtx\s?16\d\d|rtx\s?20\d\d/i;
    if (gpu8gb.test(title)) {
      return { pass: false, reason: 'LOW_VRAM_GPU_OVER_9000' };
    }
  }

  // --- OEM-коробки: пропускаем ТОЛЬКО если цена <= 11000 ---
  const oem =
    /hp omen|hp pavilion|msi mag infinite|acer predator|lenovo legion|lenovo loq|\bdell\b|alienware/i;
  if (oem.test(title) && price !== null && price > 11000) {
    return { pass: false, reason: 'OEM_OVER_11000' };
  }

  // --- Ценовые рамки ---
  if (price === null) return { pass: false, reason: 'NO_PRICE' };
  if (price < cfg.minPrice) return { pass: false, reason: 'PRICE_BELOW_MIN' };
  if (price > cfg.priceHardMax) return { pass: false, reason: 'PRICE_ABOVE_MAX' };

  return { pass: true, reason: 'PASS' };
}
