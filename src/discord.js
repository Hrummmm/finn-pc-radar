import { config } from './config.js';

const COLORS = {
  'Срочно брать': 0xed4245,
  'Супер-топ': 0xfee75c,
  'Стоит проверить': 0x57f287,
  'На грани': 0x99aab5,
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Собрать payload сообщения (content + embed) для сделки. */
export function buildDealPayload(deal, { priceDrop } = {}) {
  const urgent = deal.verdict === 'Срочно брать' || deal.segment === 'Супер-топ';
  let content = '';
  if (urgent && config.discordUserId) content = `🚨 <@${config.discordUserId}> **СРОЧНО БРАТЬ!**`;

  const lines = [];
  if (priceDrop) lines.push(`📉 PRICE_DROP (было ${priceDrop.old} → стало ${priceDrop.new})`);
  lines.push(`Железо: ${deal.specs_line}`);
  lines.push(`Цена: ${deal.price_nok} kr → Итог с доставкой: ${deal.total_nok} kr | Торг до: ${deal.haggle_nok} kr`);
  lines.push(`Суть: ${deal.summary}`);
  if (deal.needs_check) lines.push('⚠️ Нужна ручная проверка (не все компоненты указаны)');
  lines.push(`Вердикт: ${deal.verdict}`);
  lines.push('Что написать (NO):');
  lines.push('```' + '\n' + deal.message_no + '\n' + '```');
  lines.push(`Перевод: ${deal.message_ru}`);

  const embed = {
    color: COLORS[deal.verdict] ?? COLORS['На грани'],
    title: `[${deal.segment}] ${deal.title || '(uten tittel)'} | ${deal.finn_code}`,
    url: deal.url,
    description: lines.join('\n'),
  };
  return { content, embeds: [embed] };
}

async function webhookFetch(pathSuffix, method, payload) {
  const base = config.discordWebhookUrl.replace(/\/+$/, '');
  const url = pathSuffix ? `${base}${pathSuffix}` : `${base}?wait=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => '');
      throw new Error(`Discord ${method} HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Опубликовать сделку в Discord. POST ?wait=true → вернёт { id } сообщения.
 * Без DISCORD_WEBHOOK_URL — null (молчаливый пропуск, радар работает как раньше).
 */
export async function postDiscord(deal) {
  if (!config.discordWebhookUrl) {
    console.log('Discord: DISCORD_WEBHOOK_URL не задан — публикация пропущена.');
    return null;
  }
  const res = await webhookFetch('', 'POST', buildDealPayload(deal));
  const body = await res.json().catch(() => ({}));
  await sleep(300); // Discord лимитирует webhook: 5 запросов / 2 с
  return body && body.id ? body.id : null;
}

/** Отредактировать сообщение (PATCH). priceDrop — { old, new } для строки PRICE_DROP. */
export async function updateDiscordMessage(messageId, deal, { priceDrop } = {}) {
  if (!config.discordWebhookUrl) return false;
  await webhookFetch(`/messages/${encodeURIComponent(messageId)}`, 'PATCH', buildDealPayload(deal, { priceDrop }));
  await sleep(300);
  return true;
}

/** Удалить сообщение; HTTP 404 игнорируется (уже удалено). */
export async function deleteDiscordMessage(messageId) {
  if (!config.discordWebhookUrl) return false;
  await webhookFetch(`/messages/${encodeURIComponent(messageId)}`, 'DELETE');
  await sleep(300);
  return true;
}
