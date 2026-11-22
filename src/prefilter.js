/**
 * Этап 3: жёсткий пре-фильтр по ЗАГОЛОВКУ (до загрузки карточки).
 * Чистая функция: возвращает { pass, reason }.
 */

// Apple-устройства — не интересуют
const APPLE = /\bimac\b|\bmac\s?mini\b|\bmac\s?studio\b|\bmac\s?pro\b|\bmacbook\b|\bapple\b/i;
// Офисные линейки / серверы / рабстанции / мини-ПК
const OFFICE =
  /elitedesk|prodesk|thinkcentre|thinkstation|optiplex|precision|\bhp\s?z[2468]\b|workstation|arbeidsstasjon|mini[\s-]?pc|intel\s?nuc|\bnuc\b|gmktec|beelink|minisforum|amiga|alt-i-ett|xeon|quadro/i;
// Дешёвые OEM-серии — отсев только при цене > 11000
const CHEAP_OEM = /victus|acer\s?nitro|acer\s?aspire|greencom/i;
// Слабые/устаревшие GPU — отсев при ЛЮБОЙ цене (заголовок в prefilter, описание в postfilter)
const WEAK_GPU =
  /gtx\s?7\d\d|gtx\s?9\d\d|gtx\s?10\d\d|gtx\s?16\d\d|rtx\s?20\d\d|rtx\s?3050|rtx\s?5050|rx\s?570\b|rx\s?580\b|rx\s?5700\b|rx\s?6600|rx\s?7600|radeon\s?780m|\b780m\b|uhd\s?graphics/i;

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

  // --- Apple ---
  if (APPLE.test(title)) return { pass: false, reason: 'APPLE' };

  // --- Офисные/серверные линейки, рабстанции, мини-ПК ---
  if (OFFICE.test(title)) return { pass: false, reason: 'OFFICE_PC' };

  // --- Дешёвые OEM-серии при цене > 11000 ---
  if (price !== null && price > 11000 && CHEAP_OEM.test(title)) {
    return { pass: false, reason: 'CHEAP_OEM' };
  }

  // --- Слабые/устаревшие GPU при любой цене ---
  if (WEAK_GPU.test(title)) return { pass: false, reason: 'WEAK_GPU' };

  // --- Классические OEM-коробки: пропускаем ТОЛЬКО если цена <= 11000 ---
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

/**
 * Пост-фильтр по ПОЛНОМУ ОПИСАНИЮ карточки (после скачивания, до отчёта).
 * ad — результат parseAdPage (description уже включает fallback на JSON-LD),
 * lot — лот из ленты. Возвращает { pass, reason }.
 * Отсеянные лоты вызывающий код ВСЁ РАВНО регистрирует в seen.json.
 */
export function postfilter(ad, lot, cfg) {
  const text = `${ad.description || ''}\n${ad.title || ''}`.toLowerCase();
  if (!text.trim()) return { pass: true, reason: 'PASS' }; // нет текста — нечего фильтровать
  const price = ad.price ?? lot.price ?? null;

  // Apple / офисные линейки / Xeon / Quadro в описании
  if (APPLE.test(text) || OFFICE.test(text)) {
    return { pass: false, reason: 'DESC_APPLE_OFFICE' };
  }

  // OEM-модели дороже 11000
  const oemStrict =
    /hp\s?omen|hp\s?pavilion|hp\s?victus|lenovo\s?legion|lenovo\s?loq|acer\s?predator|acer\s?nitro|msi\s?mag\s?infinite|alienware/i;
  if (price !== null && price > 11000 && oemStrict.test(text)) {
    return { pass: false, reason: 'DESC_OEM_OVER_11000' };
  }

  // Слабые GPU дороже 9000. Исключение: 4060 ti / 5060 ti с 16 GB.
  // Для Ti-моделей 16 GB засчитывается ТОЛЬКО если «16 gb» встречается в пределах
  // 25 символов ПОСЛЕ упоминания модели GPU; «8 gb» в тех же ±25 символах — реджект
  // (иначе 8GB-карточки проскакивали из-за «16GB DDR5» в другом месте описания).
  if (price !== null && price > 9000) {
    if (WEAK_GPU.test(text)) return { pass: false, reason: 'DESC_WEAK_GPU' };

    const gpuRe = /(?:rtx\s*)?(?:4060|5060)\s*ti\b/gi;
    let m;
    let has16GbModel = false;
    while ((m = gpuRe.exec(text)) !== null) {
      const winStart = Math.max(0, m.index - 25);
      const near = text.slice(winStart, m.index + 25);
      if (/8\s*gb/.test(near)) return { pass: false, reason: 'DESC_WEAK_GPU' };
      const after = text.slice(m.index, m.index + 25);
      if (/16\s*gb/.test(after)) has16GbModel = true;
    }
    // Есть упоминание 4060/5060 (с ti), но без подтверждённых 16 GB рядом с моделью
    const anyTi = /(?:rtx\s*)?(?:4060|5060)\s*ti\b/i.test(text);
    if (anyTi && !has16GbModel) return { pass: false, reason: 'DESC_WEAK_GPU' };
  }

  return { pass: true, reason: 'PASS' };
}
