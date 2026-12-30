import 'dotenv/config';

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const pcConfig = {
  gmailUser: process.env.GMAIL_USER || '',
  gmailAppPassword: process.env.GMAIL_APP_PASSWORD || '',
  targetEmail: process.env.TARGET_EMAIL || '',
  enableEmail: process.env.ENABLE_EMAIL === 'true',
  finnCategoryCode: process.env.PC_FINN_CATEGORY_CODE || '2.93.3215.44',
  finnMaxPrice: int(process.env.PC_FINN_MAX_PRICE, 16000),
  targetMaxTotal: int(process.env.PC_TARGET_MAX_TOTAL, 13000),
  valueMaxTotal: int(process.env.PC_VALUE_MAX_TOTAL, 11000),
  priceHardMaxTotal: int(process.env.PC_PRICE_HARD_MAX_TOTAL, 16000),
  priceDropThreshold: int(process.env.PC_PRICE_DROP_THRESHOLD, 500),
  maxSeenAgeDays: int(process.env.PC_MAX_SEEN_AGE_DAYS, 60),
  listingPages: 2,
  cardsMax: int(process.env.PC_CARDS_MAX, 80),
  am5Only: process.env.PC_AM5_ONLY === 'true',
  dailyDigest: process.env.DAILY_DIGEST !== 'false',
  digestHour: Math.min(23, Math.max(0, int(process.env.DIGEST_HOUR, 20))),
  dryRun: process.env.DRY_RUN === 'true' || process.argv.includes('--dry-run'),
};

export function pcListingUrl(page) {
  const params = new URLSearchParams({
    product_category: pcConfig.finnCategoryCode,
    sort: 'PUBLISHED_DESC',
    price_to: String(pcConfig.finnMaxPrice),
    page: String(page),
  });
  return `https://www.finn.no/recommerce/forsale/search?${params.toString()}`;
}

export function validatePcMailConfig() {
  const missing = [];
  if (!pcConfig.gmailUser) missing.push('GMAIL_USER');
  if (!pcConfig.gmailAppPassword) missing.push('GMAIL_APP_PASSWORD');
  if (!pcConfig.targetEmail) missing.push('TARGET_EMAIL');
  return missing;
}
