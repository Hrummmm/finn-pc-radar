import nodemailer from 'nodemailer';
import { pcConfig } from './pc-config.js';

function osloTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Oslo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function buildLotBlock(candidate, index) {
  const specs = candidate.specs || {};
  const flags = [
    candidate.ramCheck ? 'RAM: CHECK' : null,
    candidate.topTier && candidate.total > 13000 ? 'TOP_TIER' : null,
    candidate.intel1314Check ? 'INTEL_1314_CHECK' : null,
  ].filter(Boolean);
  return [
    `=== PC #${index + 1} ===`,
    `FINN_CODE: ${candidate.finn_code}`,
    `URL: ${candidate.url}`,
    candidate.status === 'PRICE_DROP'
      ? `STATUS: PRICE_DROP ${candidate.previous_price} kr -> ${candidate.price} kr`
      : 'STATUS: NEW',
    `TIER: ${candidate.tier || 'AM5'}`,
    `TITLE: ${candidate.title}`,
    `PRICE_NOK: ${candidate.price ?? '[?]'}`,
    `TOTAL_NOK: ${candidate.total ?? '[?]'}`,
    `SPECS: CPU=${specs.CPU || '[?]'} | GPU=${specs.GPU || '[?]'} | RAM=${specs.RAM || '[?]'} | SSD=${specs.SSD || '[?]'}`,
    `FLAGS: ${flags.length ? flags.join(', ') : 'NONE'}`,
    `SHIPPING_INFO: ${candidate.shipping_info || 'n/a'}`,
    `LOCATION: ${candidate.location || 'n/a'}`,
    `PUBLISHED: ${candidate.published_at || candidate.ad?.published_at || 'n/a'}`,
    'FULL_DESCRIPTION:',
    candidate.ad?.description || '(не удалось извлечь описание)',
  ].join('\n');
}

export function buildPcEmail(candidates) {
  return {
    subject: `[FINN-PC-RADAR] Новые ПК (${candidates.length} шт.) — ${osloTimestamp()}`,
    text: candidates.map(buildLotBlock).join('\n\n\n'),
  };
}

export async function sendPcBatch(candidates) {
  const { subject, text } = buildPcEmail(candidates);
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: pcConfig.gmailUser, pass: pcConfig.gmailAppPassword.replace(/\s/g, '') },
  });
  await transporter.sendMail({
    from: `"Finn PC Radar" <${pcConfig.gmailUser}>`,
    to: pcConfig.targetEmail,
    subject,
    text,
  });
  return subject;
}
