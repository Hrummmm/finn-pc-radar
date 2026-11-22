/**
 * Общая математика сделок: итоговая цена с доставкой и разумный торг.
 * Используется и аудитором (src/auditor.js), и обновлением data/active_deals.json.
 */

/**
 * Итог = цена + 600 NOK если доставка не «Gratis frakt».
 * priceNok === null → null.
 */
export function computeTotal(priceNok, shippingInfo) {
  if (!Number.isFinite(priceNok)) return null;
  const gratis = /gratis frakt/i.test(shippingInfo || '');
  return priceNok + (gratis ? 0 : 600);
}

/**
 * Торг: 5–12% от итоговой цены; до 15%, если объявление висит больше 3 недель.
 * Детерминированно (без случайности), округление до 50 kr, минимум 200 kr.
 */
export function computeHaggle(totalNok, publishedAt) {
  if (!Number.isFinite(totalNok)) return null;
  let pct = 0.1; // середина диапазона 5–12%
  const t = Date.parse(publishedAt || '');
  if (Number.isFinite(t) && Date.now() - t > 21 * 24 * 60 * 60 * 1000) pct = 0.15;
  const raw = totalNok * pct;
  return Math.max(200, Math.round(raw / 50) * 50);
}
