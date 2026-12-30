/**
 * Двухступенчатые жёсткие фильтры для эргономичных офисных кресел.
 *
 * Этап 3 (prefilter) — по данным ЛЕНТЫ: заголовок, цена, локация.
 * Этап 4 (postfilter) — по ПОЛНОМУ ОПИСАНИЮ карточки + локации + доставке.
 *
 * Обе ступени — чистые функции { pass, reason, ... }.
 */

// ---------------------------------------------------------------------------
// WHITELIST брендов/моделей. Пропускаем ТОЛЬКО их.
// tier: 'TOP_SCANDI' — топ-тир, 'BUDGET' — только при цене <= budgetMaxPrice.
// ---------------------------------------------------------------------------

export const BUDGET_MAX_PRICE = 2500;

// [regex, brandLabel, tier]
const WHITELIST = [
  [/\bkinnarps\b/i, 'Kinnarps (6000/8000/9000/Plus/Capella)', 'TOP_SCANDI'],
  [/\brh\s*logic\b|\brh\b|\bmereo\b|\bactiv\b/i, 'RH (Logic/Mereo/Activ)', 'TOP_SCANDI'],
  [/\bh[åa]g\b|\bsofi\b|\bcreed\b|\bh0[45]\b|\bfutu\b|\btribute\b|\bcapisco\b/i, 'HÅG (Sofi/Creed/H04/H05/Futu/Tribute/Capisco)', 'TOP_SCANDI'],
  [/\bsavo\b/i, 'Savo (S3/Soul/Spine/Invite/Ikon)', 'TOP_SCANDI'],
  [/herman\s*miller|\baeron\b|\bmirra\b|\bembody\b|\bsayl\b/i, 'Herman Miller (Aeron/Mirra/Embody/Sayl)', 'TOP_SCANDI'],
  [/\bsteelcase\b|steelcase\s+(leap|gesture|think|please)/i, 'Steelcase (Leap/Gesture/Think/Please)', 'TOP_SCANDI'],
  [/malmstolen/i, 'Malmstolen', 'TOP_SCANDI'],
  [/\bvitra\b|vitra\s+(id\s*trim|headline)/i, 'Vitra (ID Trim/Headline)', 'TOP_SCANDI'],
  [/\bmartela\b/i, 'Martela (Logic/James)', 'TOP_SCANDI'],
  [/kab\s*seating/i, 'KAB Seating', 'TOP_SCANDI'],
  [/\bflokk\b/i, 'Flokk', 'TOP_SCANDI'],
  [/giroflex/i, 'Giroflex', 'TOP_SCANDI'],
  [/interstuhl/i, 'Interstuhl', 'TOP_SCANDI'],
  [/\bsedus\b/i, 'Sedus', 'TOP_SCANDI'],
  [/haworth/i, 'Haworth', 'TOP_SCANDI'],
  [/humanscale/i, 'Humanscale', 'TOP_SCANDI'],
  // Бюджетный тир — ТОЛЬКО если цена <= 2500 kr
  [/järvfjället|jarvfjallet/i, 'IKEA Järvfjället', 'BUDGET'],
  [/\bsihoo\b|sihoo\s+(m57|c300|doro)/i, 'Sihoo (M57/C300/Doro)', 'BUDGET'],
  [/svive\s+nord\s+prestige/i, 'Svive Nord Prestige', 'BUDGET'],
  [/matchspel/i, 'IKEA Matchspel', 'BUDGET'],
  [/gruppspel/i, 'IKEA Gruppspel', 'BUDGET'],
];

// ---------------------------------------------------------------------------
// АВТО-БАН (всегда реджект).
// ---------------------------------------------------------------------------

// Игровые/мусор. Svive баним, КРОМЕ «Svive Nord Prestige» (обрабатывается отдельно).
const GAMING =
  /gaming\s*stol|gamingstol|gaming[-\s]?chair|\bdxr?acer\b|\bak\s?racing\b|akracing|secret\s?lab|secretlab|arozzi|noble\s?chairs|noblechairs|\bl33t\b|\btrust\b|\bdacota\b|\bcepters?\b|mission\s?sg|renberget|millberget|flintan|skruvsta|hattefj[äa]ll|langfj[äa]ll|\bmarkus\b/i;
// Не тот тип мебели
const WRONG_TYPE =
  /spisestol|barstol|barnestol|krakk|bes[øo]ksstol|konferansestol|m[øo]teromsstol|loungestol|lenestol|kontorpult|skrivebord/i;
// Убитые / некомплект / непродажа
const BROKEN =
  /defekt|[øo]delag[td]|siger|gassylinder|repobjekt|reservedeler|[øo]nskes\s*kj[øo]pt|kj[øo]pes\b|utleie/i;
// Отдельные запчасти, а не кресло (например, «Armlener til håg stol»).
const PARTS_ONLY = /^\s*(?:armlener|armlene|nakkest[øo]tte|hodest[øo]tte|hjul|sete|rygg)\s+(?:til|for)\b/i;
// Критично: явно нет подлокотников/подголовника
const NO_ARMRESTS = /uten\s+armlen|mangler\s+armlen|ikke\s+armlen/i;
const NO_HEADREST = /uten\s+(nakke|hode)st[øo]tte|mangler\s+(nakke|hode)st[øo]tte/i;

// Признаки отправки в описании
const CAN_SEND = /kan\s+sendes|sender\s+gjerne|\bposten\b|\bfrakt\b/i;
const PICKUP_ONLY = /m[åa]\s+hentes|kun\s+henting|sendes\s+ikke|hentes\s+i/i;

// Локация пользователя: 8800 Sandnessjøen (Nordland/Helgeland)
const LOCAL_WORDS = /sandnessj[øo]en|alstahaug|mosj[øo]en|mo\s+i\s+rana|bod[øo]|br[øo]nn[øo]ysund|nordland|helgeland/i;

/** Извлечь почтовый индекс (4 цифры) из строки локации. */
function extractPostcode(location) {
  const m = String(location || '').match(/\b(\d{4})\b/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function isNordlandPostcode(pc) {
  return pc !== null && pc >= 8000 && pc <= 8999;
}

/** Найти совпадение по whitelist. Возвращает { brand, tier } или null. */
function matchWhitelist(text) {
  for (const [re, brand, tier] of WHITELIST) {
    if (re.test(text)) return { brand, tier };
  }
  return null;
}

/**
 * Этап 3 — пре-фильтр по данным ленты (заголовок/цена).
 * Whitelist здесь проверяется по заголовку; если бренд не в заголовке —
 * лот уходит в карточку с флагом whitelistPending (бренд может быть в описании).
 */
export function prefilter(lot, cfg) {
  const title = (lot.title || '').toLowerCase();
  const price = lot.price;

  // --- Статус / тип объявления ---
  if (/\bsolgt\b/.test(title)) return { pass: false, reason: 'STATUS_SOLGT' };
  if (/\breservert\b/.test(title)) return { pass: false, reason: 'STATUS_RESERVERT' };
  if (/[øo]nskes\s*kj[øo]pt/.test(title)) return { pass: false, reason: 'STATUS_WANTED' };
  if (/\bbytte\b/.test(title)) return { pass: false, reason: 'EXCHANGE' };
  if (/\butleie\b/.test(title)) return { pass: false, reason: 'RENTAL' };

  // --- Ценовые рамки («Gis bort», цена null/0, НЕ исключаем) ---
  if (price !== null && price > cfg.priceHardMax) {
    return { pass: false, reason: 'PRICE_ABOVE_MAX' };
  }

  // --- Svive: баним всё, кроме «Nord Prestige» ---
  if (/\bsvive\b/i.test(title) && !/nord\s+prestige/i.test(title)) {
    return { pass: false, reason: 'GAMING_SVIVE' };
  }

  // --- Жёсткие авто-баны по заголовку ---
  if (GAMING.test(title)) return { pass: false, reason: 'GAMING_CHAIR' };
  if (WRONG_TYPE.test(title)) return { pass: false, reason: 'WRONG_TYPE' };
  if (BROKEN.test(title)) return { pass: false, reason: 'BROKEN_OR_PARTS' };
  if (PARTS_ONLY.test(title)) return { pass: false, reason: 'PARTS_ONLY' };

  // --- Whitelist по заголовку ---
  const hit = matchWhitelist(title);
  if (hit) {
    if (hit.tier === 'BUDGET' && price !== null && price > BUDGET_MAX_PRICE) {
      return { pass: false, reason: 'BUDGET_TIER_OVER_2500' };
    }
    return { pass: true, reason: 'PASS', brandMatch: hit.brand, tier: hit.tier };
  }

  // Бренда в заголовке нет — решаем по полному описанию (этап 4)
  return { pass: true, reason: 'PASS', brandMatch: null, tier: null, whitelistPending: true };
}

/**
 * Этап 4 — пост-фильтр по полному описанию карточки.
 * ad — результат parseAdPage, lot — лот из ленты.
 * Возвращает { pass, reason, brandMatch, tier, headrest, armrests, shippingLabel, isLocal }.
 */
export function postfilter(ad, lot, cfg) {
  const text = `${ad.title || ''}\n${ad.description || ''}`.toLowerCase();
  const price = ad.price ?? lot.price ?? null;
  const location = `${ad.location || ''} ${lot.location || ''}`;

  // --- Статус / непродажа в полном тексте ---
  if (/\bsolgt\b/.test(text)) return { pass: false, reason: 'STATUS_SOLGT' };
  if (/[øo]nskes\s*kj[øo]pt|\bkj[øo]pes\b/.test(text)) return { pass: false, reason: 'STATUS_WANTED' };
  if (/\butleie\b/.test(text)) return { pass: false, reason: 'RENTAL' };

  // --- Svive-исключение (защита от «Svive Nord Prestige») ---
  if (/\bsvive\b/i.test(text) && !/nord\s+prestige/i.test(text)) {
    return { pass: false, reason: 'GAMING_SVIVE' };
  }

  // --- Жёсткие авто-баны ---
  if (GAMING.test(text)) return { pass: false, reason: 'GAMING_CHAIR' };
  if (WRONG_TYPE.test(text)) return { pass: false, reason: 'WRONG_TYPE' };
  if (BROKEN.test(text)) return { pass: false, reason: 'BROKEN_OR_PARTS' };
  if (PARTS_ONLY.test(ad.title || '') || PARTS_ONLY.test(ad.description || '')) {
    return { pass: false, reason: 'PARTS_ONLY' };
  }

  // --- Критично: явное отсутствие подлокотников/подголовника ---
  if (NO_ARMRESTS.test(text)) return { pass: false, reason: 'NO_ARMRESTS' };
  if (NO_HEADREST.test(text)) return { pass: false, reason: 'NO_HEADREST' };

  // --- WHITELIST: пропускаем ТОЛЬКО бренды/модели из списка ---
  const hit = matchWhitelist(text);
  if (!hit) return { pass: false, reason: 'NO_WHITELIST_MATCH' };
  if (hit.tier === 'BUDGET' && price !== null && price > BUDGET_MAX_PRICE) {
    return { pass: false, reason: 'BUDGET_TIER_OVER_2500' };
  }

  // --- Доставка и география (пользователь в 8800 Sandnessjøen, Nordland) ---
  const shippingText = `${ad.shipping_info || ''}\n${ad.description || ''}`;
  const hasFiksFerdig = /fiks\s+ferdig/i.test(shippingText);
  const canSend = hasFiksFerdig || CAN_SEND.test(ad.description || '');
  const pc = extractPostcode(location) ?? extractPostcode(ad.description || '');
  const isLocal = isNordlandPostcode(pc) || LOCAL_WORDS.test(location);

  // ПРОПУСК, если: Fiks ferdig / «kan sendes» ИЛИ локация в Nordland
  let shippingLabel;
  if (hasFiksFerdig) shippingLabel = 'Fiks ferdig (+frakt)';
  else if (canSend) shippingLabel = 'Kan sendes';
  else if (isLocal) shippingLabel = 'Lokalt Nordland';
  else shippingLabel = 'n/a';

  if (!canSend && !isLocal) {
    // РЕДЖЕКТ только при явном «только самовывоз» вне Нордланда
    if (PICKUP_ONLY.test(ad.description || '')) {
      return { pass: false, reason: 'PICKUP_ONLY_FAR_AWAY' };
    }
    // Ни доставки, ни локальности, и локация явно вне 8000–8999 — реджект
    if (pc !== null && !isNordlandPostcode(pc)) {
      return { pass: false, reason: 'FAR_AWAY_NO_SHIPPING' };
    }
    // Локация неизвестна/не распарсилась — пропускаем с пометкой n/a
  }

  // --- Флаги для письма ---
  const headrest = /nakkest[øo]tte|hodest[øo]tte|headrest|nakkepute/i.test(text) ? 'YES' : 'CHECK_PHOTO';
  const armrests = /armlener|armlene|armrest/i.test(text) ? 'YES' : 'CHECK_PHOTO';

  return {
    pass: true,
    reason: 'PASS',
    brandMatch: hit.brand,
    tier: hit.tier === 'BUDGET' ? 'BUDGET_OK' : 'TOP_SCANDI',
    headrest,
    armrests,
    shippingLabel,
    isLocal,
  };
}
