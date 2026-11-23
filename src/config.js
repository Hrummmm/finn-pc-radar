import 'dotenv/config';

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Целевые бренды для отдельного прохода поиска (q=...).
 * Используются, когда свежих лотов бренда мало на первых страницах ленты.
 */
export const BRAND_QUERIES = [
  'kinnarps',
  'håg',
  'savo',
  'rh+logic',
  'herman+miller',
  'steelcase',
  'malmstolen',
];

export const config = {
  gmailUser: process.env.GMAIL_USER || '',
  gmailAppPassword: process.env.GMAIL_APP_PASSWORD || '',
  targetEmail: process.env.TARGET_EMAIL || '',
  // Почта — главный и единственный канал отчётов. В workflow ENABLE_EMAIL: 'true'.
  enableEmail: process.env.ENABLE_EMAIL === 'true',

  // Discord выключен ПО УМОЛЧАНИЮ. Включить можно только явно: ENABLE_DISCORD=true
  // (код модуля src/discord.js сохранён, но из пайплайна не вызывается).
  enableDiscord: process.env.ENABLE_DISCORD === 'true',
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
  discordUserId: process.env.DISCORD_USER_ID || '',

  // Gemini-аудитор выключен ПО УМОЛЧАНИЮ. Включить можно только явно: ENABLE_AUDITOR=true
  // (код модуля src/auditor.js сохранён, но из пайплайна не вызывается).
  enableAuditor: process.env.ENABLE_AUDITOR === 'true',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  auditorMock: process.env.AUDITOR_MOCK === '1',

  // Категория «Kontorstoler / kontormøbler» на Finn recommerce (møbler -> kontor -> kontorstoler).
  finnCategoryCode: process.env.FINN_CATEGORY_CODE || '2.78.5196.215',
  finnMaxPrice: int(process.env.FINN_MAX_PRICE, 5000),
  priceDropThreshold: int(process.env.PRICE_DROP_THRESHOLD, 200),
  maxSeenAgeDays: int(process.env.MAX_SEEN_AGE_DAYS, 60),

  listingPages: int(process.env.LISTING_PAGES, 3),
  priceHardMax: int(process.env.FINN_MAX_PRICE, 5000), // перестраховка сверх фильтра ленты

  dryRun: process.env.DRY_RUN === 'true' || process.argv.includes('--dry-run'),
};

/** URL выдачи категории, страница n (1-based). */
export function listingUrl(page) {
  const params = new URLSearchParams({
    product_category: config.finnCategoryCode,
    sort: 'PUBLISHED_DESC',
    price_to: String(config.finnMaxPrice),
    page: String(page),
  });
  return `https://www.finn.no/recommerce/forsale/search?${params.toString()}`;
}

/** URL брендового прохода: поиск по запросу q в той же категории. */
export function brandSearchUrl(query) {
  const params = new URLSearchParams({
    product_category: config.finnCategoryCode,
    sort: 'PUBLISHED_DESC',
    price_to: String(config.finnMaxPrice),
    q: query,
  });
  return `https://www.finn.no/recommerce/forsale/search?${params.toString()}`;
}

/** URL карточки по finn-коду. */
export function adUrl(finnCode) {
  return `https://www.finn.no/recommerce/forsale/item/${encodeURIComponent(finnCode)}`;
}

export function validateMailConfig() {
  const missing = [];
  if (!config.gmailUser) missing.push('GMAIL_USER');
  if (!config.gmailAppPassword) missing.push('GMAIL_APP_PASSWORD');
  if (!config.targetEmail) missing.push('TARGET_EMAIL');
  return missing;
}
