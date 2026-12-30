import * as cheerio from 'cheerio';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'nb-NO,nb;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  Connection: 'keep-alive',
  'Upgrade-Insecure-Requests': '1',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => Math.floor(Math.random() * ms);

/** Случайная пауза 1.5–3.0 сек между запросами к карточкам. */
export function randomCardDelay() {
  return 1500 + Math.random() * 1500;
}

/**
 * Общий GET Finn.no: 20 с таймаут, максимум 3 попытки, backoff 2→4→8 с.
 * Повторяем только сетевые сбои/таймауты, 429 и 5xx. 403 и прочие 4xx
 * возвращаются вызывающему коду сразу: страница пропускается, прогон живёт.
 */
export async function fetchPage(url, { attempts = 3, timeoutMs = 20000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: controller.signal });
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        lastError = new Error(`HTTP ${res.status} для ${url}`);
        if (attempt < attempts) {
          await sleep(2000 * 2 ** (attempt - 1) + jitter(250));
          continue;
        }
        break;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} для ${url} (без retry)`);
        err.status = res.status;
        throw err;
      }
      return await res.text();
    } catch (err) {
      lastError = err;
      if (err.status || attempt === attempts) break;
      await sleep(2000 * 2 ** (attempt - 1) + jitter(250));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Извлечь finn-код из URL карточки. */
export function extractFinnCode(href) {
  if (!href) return null;
  const itemMatch = href.match(/\/item\/(\d{6,})/);
  if (itemMatch) return itemMatch[1];
  const paramMatch = href.match(/finnkode=(\d+)/);
  return paramMatch ? paramMatch[1] : null;
}

function parsePriceText(text) {
  // «12 500 kr», «12500kr» или «12 500,-»
  const m = String(text || '')
    .replace(/[\s\u00a0]/g, '')
    .match(/(\d+)(?:kr|,-)/i);
  return m ? Number.parseInt(m[1], 10) : null;
}

/**
 * Парсинг страницы выдачи Finn.no (article.sf-search-ad).
 * Возвращает [{ finn_code, title, price, url, location, published_at }].
 */
export function parseListingPage(html) {
  const $ = cheerio.load(html);
  const articles = [];

  $('article').each((_, el) => {
    const $el = $(el);

    const $link = $el.find('a[href*="/item/"], a[href*="finnkode="]').first();
    const href = $link.attr('href');
    if (!href) return;
    const url = href.startsWith('http') ? href : `https://www.finn.no${href}`;

    const finnCode = extractFinnCode(href);
    if (!finnCode) return;

    const title =
      $el.find('h1, h2, h3').first().text().trim() ||
      $link.text().trim();
    if (!title) return;

    // Цена: span с font-bold («12 500 kr»), либо null («Gis bort», «Ønskes kjøpt»)
    const articleText = $el.text();
    let price = parsePriceText(articleText);
    if (/\b(Gis bort|Ønskes kjøpt)\b/i.test(articleText) && !/kr/.test(articleText)) {
      price = null;
    }

    // Тип объявления: «Ønskes kjøpt» (покупают) — потом режется фильтром, «Gis bort» — ок
    const ad_type = /ønskes\s*kjøpt/i.test(articleText)
      ? 'wanted'
      : /gis\s*bort/i.test(articleText)
        ? 'free'
        : 'sale';

    // Гео и возраст: первый .s-text-subtle контейнер — «<sted> <tid>»
    let location = '';
    let published = null;
    const $meta = $el.find('div.s-text-subtle').first();
    const spans = $meta.find('span').toArray().map((s) => $(s).text().trim()).filter(Boolean);
    if (spans.length > 0) location = spans[0];
    if (spans.length > 1) published = spans[1];

    articles.push({
      finn_code: finnCode,
      title: title.replace(/\s+/g, ' ').trim(),
      price,
      url,
      location,
      published_at: published,
      ad_type,
    });
  });

  // Дедупликация внутри страницы
  const seen = new Set();
  return articles.filter((a) => {
    if (seen.has(a.finn_code)) return false;
    seen.add(a.finn_code);
    return true;
  });
}

/** JSON-LD из карточки — надёжный источник title/price/description на Finn. */
function parseJsonLd($) {
  let data = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (data) return;
    try {
      const parsed = JSON.parse($(el).html() || '');
      const node = Array.isArray(parsed) ? parsed[0] : parsed;
      if (node && (node['@type'] === 'Product' || node.name || node.offers)) data = node;
    } catch {
      /* ignore malformed block */
    }
  });
  return data;
}

function ogMeta($, prop) {
  return $(`meta[property="og:${prop}"]`).attr('content') || null;
}

/** Нормализация описания: <p> и <br> -> переносы строк, схлопывание лишних пробелов. */
function blockText($, $el) {
  const html = $el.html() || '';
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return cheerio
    .load('<div>' + withBreaks + '</div>')('div')
    .text()
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Парсинг полной карточки. Возвращает
 * { title, price, description, location, published_at, updated_at,
 *   shipping_info, badges, status, is_auction, finn_code }
 */
export function parseAdPage(html, url) {
  const $ = cheerio.load(html);
  const jsonLd = parseJsonLd($);

  const title =
    ($('[data-testid="object-title"]').first().text().trim() || $('h1').first().text().trim() ||
      (jsonLd?.name ? String(jsonLd.name).trim() : '') || ogMeta($, 'title') || '')
      .replace(/\s+/g, ' ')
      .trim();

  // Цена: JSON-LD -> текст страницы
  let price = null;
  const offer = jsonLd?.offers;
  if (offer) {
    const raw = Array.isArray(offer) ? offer[0] : offer;
    if (raw?.price) price = Number.parseInt(String(raw.price).replace(/\D/g, ''), 10) || null;
  }
  if (price === null) {
    const m = $('body').text().match(/([\d\s\u00a0]{2,12})\s*(?:kr\b|,-)/);
    if (m) price = Number.parseInt(m[1].replace(/\D/g, ''), 10) || null;
  }

  // Полное описание: секция description (не урезана), fallback — JSON-LD
  let description = '';
  const $desc = $('[data-testid="description"]');
  if ($desc.length > 0) {
    // убрать UI-элементы: кнопку «Vis hele beskrivelsen» и sr-only подсказки
    const $clean = cheerio.load($.html($desc))('[data-testid="description"]');
    $clean.find('[data-testid="toggle-description"], .sr-only, script, style').remove();
    description = blockText($, $clean);
  }
  if (!description && jsonLd?.description) description = String(jsonLd.description).trim();

  // Бейджи и доставка.
  // ВАЖНО: искать только внутри основной колонки карточки. Рекомендации
  // (article.ad-card-surface) содержат чужие «Gratis frakt»/«Fiks ferdig» —
  // они давали ложный shipping_info. Описание тоже исключаем: упоминание
  // доставки в тексте объявления обрабатывается отдельным правилом ниже.
  const $main = cheerio.load($.html());
  // рекомендации: на карточке это article > div.ad-card-surface (класс на div, не на article!)
  $main('.ad-card-surface').closest('article').remove();
  // на всякий случай — всё, что осталось от рекомендательных карточек
  $main('.ad-card-surface, .ad-card-link, .ad-card-action-hit-area').remove();
  $main('[data-testid="description"]').remove();
  const badgeTexts = $main('w-badge, span')
    .toArray()
    .map((el) => $main(el).text().trim());
  const hasBadge = (name) => badgeTexts.includes(name);
  const badges = ['Fiks ferdig', 'Gratis frakt', 'Kan sendes', 'Kan hentes'].filter(hasBadge);

  // Приоритет: явный бейдж бесплатной доставки > бейдж Fiks ferdig >
  // признаки «только самовывоз» в описании. «Gratis frakt» НИКОГДА
  // без явного бейджа в основной колонке.
  let shipping_info = null;
  if (hasBadge('Gratis frakt')) {
    shipping_info = 'Gratis frakt';
  } else if (hasBadge('Fiks ferdig')) {
    shipping_info = 'Fiks ferdig (+frakt)';
  } else if (hasBadge('Kan sendes')) {
    shipping_info = 'Kan sendes (frakt по тарифу)';
  } else if (/sendes\s+ikke|sender\s+ikke|må\s+hentes|kun\s+henting/i.test(description)) {
    shipping_info = 'Kun henting (из описания)';
  }

  // Локация и служебный блок «Sist endret … FINN-kode …»
  const location =
    $('[data-testid="object-address"]').first().text().trim().replace(/\s+/g, ' ').trim() ||
    $('[data-testid="map-link"]').first().text().trim() ||
    '';

  let updated_at = null;
  let finn_code = extractFinnCode(url);
  const infoText = $('[data-testid="object-info"]').first().text();
  const updMatch = infoText.match(/Sist endret:\s*([\d.]+)\s*kl\.\s*([\d:]+)/);
  if (updMatch) updated_at = `${updMatch[1]} ${updMatch[2]}`;
  const codeMatch = infoText.match(/FINN-kode:\s*(\d+)/);
  if (codeMatch) finn_code = codeMatch[1];

  const published_at = $('time').first().attr('datetime') || updated_at;

  return {
    finn_code,
    title,
    price,
    description,
    location,
    published_at,
    updated_at,
    shipping_info,
    badges,
    status: /Solgt/i.test(title) ? 'Solgt' : 'Til salgs',
    is_auction: url.includes('auksjonen.no'),
  };
}

/**
 * Проверка статуса объявления по URL (для data/active_deals.json).
 * Возвращает { active, reason: 'ACTIVE'|'SOLD'|'RESERVED'|'DELETED',
 *              price, shipping_info, title, description }.
 * HTTP 404/410 → DELETED без retry; статус читается со страницы:
 * Solgt → SOLD, Reservert → RESERVED, Inaktiv/Slettet → DELETED.
 * Переиспользует HEADERS / таймаут / retry-логику fetchPage.
 */
export async function checkAdStatus(url) {
  let html;
  try {
    html = await fetchPage(url);
  } catch (err) {
    if (/HTTP\s+(404|410)\b/.test(err.message)) {
      return { active: false, reason: 'DELETED', price: null, shipping_info: null, title: '', description: '' };
    }
    throw err;
  }

  const ad = parseAdPage(html, url);
  const $ = cheerio.load(html);
  // Исключаем описание и рекомендательные карточки: слова «solgt» в тексте
  // объявления (напр. «fordi jeg solgte skjermkortet») не должны давать ложный SOLD.
  $('.ad-card-surface').closest('article').remove();
  $('.ad-card-surface, .ad-card-link, .ad-card-action-hit-area').remove();
  $('[data-testid="description"]').remove();
  const pageText = $('body').text();

  let reason = 'ACTIVE';
  if (/\bsolgt\b/i.test(pageText)) reason = 'SOLD';
  else if (/\breservert\b/i.test(pageText)) reason = 'RESERVED';
  else if (/\b(inaktiv|slettet)\b/i.test(pageText)) reason = 'DELETED';

  return {
    active: reason === 'ACTIVE',
    reason,
    price: ad.price,
    shipping_info: ad.shipping_info,
    title: ad.title,
    description: ad.description,
  };
}
