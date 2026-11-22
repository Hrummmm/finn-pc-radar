import 'dotenv/config';

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  gmailUser: process.env.GMAIL_USER || '',
  gmailAppPassword: process.env.GMAIL_APP_PASSWORD || '',
  targetEmail: process.env.TARGET_EMAIL || '',
  // Почта отправляется ТОЛЬКО при ENABLE_EMAIL === 'true' (в Actions не задано → тихо)
  enableEmail: process.env.ENABLE_EMAIL === 'true',

  // Gemini-аудитор (src/auditor.js)
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  auditorMock: process.env.AUDITOR_MOCK === '1',

  // Discord (src/discord.js) — без webhook модули молча пропускаются
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
  discordUserId: process.env.DISCORD_USER_ID || '',

  // Дефолт — точный код категории «Stasjonær PC» (Elektronikk og hvitevarer -> Data).
  // Старый код 0.67 = корень Torget, он НЕ фильтрует по PC — не используй его.
  finnCategoryCode: process.env.FINN_CATEGORY_CODE || '2.93.3215.44',
  finnMaxPrice: int(process.env.FINN_MAX_PRICE, 21000),
  priceDropThreshold: int(process.env.PRICE_DROP_THRESHOLD, 500),
  minPrice: int(process.env.MIN_PRICE, 4500),
  maxSeenAgeDays: int(process.env.MAX_SEEN_AGE_DAYS, 60),

  listingPages: 2,
  priceHardMax: 21000, // перестраховка сверх фильтра ленты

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

/** URL карточки по finn-коду (общий шаблон bap/forsale). */
export function adUrl(finnCode) {
  return `https://www.finn.no/bap/forsale/ad.html?finnkode=${encodeURIComponent(finnCode)}`;
}

export function validateMailConfig() {
  const missing = [];
  if (!config.gmailUser) missing.push('GMAIL_USER');
  if (!config.gmailAppPassword) missing.push('GMAIL_APP_PASSWORD');
  if (!config.targetEmail) missing.push('TARGET_EMAIL');
  return missing;
}
