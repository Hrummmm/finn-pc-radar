import nodemailer from 'nodemailer';
import { config } from './config.js';

function osloTimestamp(date = new Date()) {
  // sv-SE локаль даёт ISO-подобный формат «YYYY-MM-DD HH:mm»
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Oslo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function buildLotBlock(candidate, index) {
  const lines = [
    `=== CHAIR #${index + 1} ===`,
    `FINN_CODE: ${candidate.finn_code}`,
    `URL: ${candidate.url}`,
  ];
  if (candidate.status === 'PRICE_DROP') {
    lines.push(`STATUS: PRICE_DROP (${candidate.previous_price} kr -> ${candidate.price} kr)`);
  } else {
    lines.push('STATUS: NEW');
  }
  lines.push(
    `TIER: ${candidate.tier ?? 'n/a'}`,
    `BRAND_MATCH: ${candidate.brandMatch ?? 'n/a'}`,
    `TITLE: ${candidate.title}`,
    `PRICE_NOK: ${candidate.price ?? 'unknown'}`,
    `SHIPPING_INFO: ${candidate.shippingLabel ?? candidate.shipping_info ?? 'n/a'}`,
    `LOCATION: ${candidate.location || 'n/a'}`,
    `HEADREST: ${candidate.headrest ?? 'CHECK_PHOTO'}`,
    `ARMRESTS: ${candidate.armrests ?? 'CHECK_PHOTO'}`,
    `PUBLISHED: ${candidate.published_at || candidate.ad?.published_at || 'n/a'}`,
    'FULL_DESCRIPTION:',
    candidate.ad?.description || '(не удалось извлечь описание)',
  );
  return lines.join('\n');
}

export function buildEmail(candidates) {
  const subject = `[FINN-CHAIR-RADAR] Новые кресла (${candidates.length} шт.) — ${osloTimestamp()}`;
  const body = candidates.map(buildLotBlock).join('\n\n\n');
  return { subject, text: body };
}

function createTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: config.gmailUser,
      pass: config.gmailAppPassword.replace(/\s/g, ''),
    },
  });
}

/** Отправка одного батч-письма. candidates.length >= 1. */
export async function sendBatch(candidates) {
  const { subject, text } = buildEmail(candidates);
  const transporter = createTransport();
  await transporter.sendMail({
    from: `"Finn Chair Radar" <${config.gmailUser}>`,
    to: config.targetEmail,
    subject,
    text,
  });
  return subject;
}
