import nodemailer from 'nodemailer';
import { pcConfig } from './pc-config.js';

function osloTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Oslo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

export function osloDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Oslo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value;
  return { date: `${value('year')}-${value('month')}-${value('day')}`, hour: Number(value('hour')) };
}

export function shouldSendDailyDigest({ candidatesCount, state, now = new Date(), enabled = true, digestHour = 20 }) {
  const { date, hour } = osloDateTime(now);
  return enabled && candidatesCount === 0 && state.lastDigestDate !== date && hour >= digestHour;
}

export function buildPcDigest({ date, viewed, newCount, priceDropCount, rejectionCounters, state }) {
  const topReasons = Object.entries(rejectionCounters)
    .filter(([reason]) => reason !== 'PASS')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5);
  return {
    subject: `[FINN-PC-RADAR] Дневной дайджест — ${date}`,
    text: [
      'Радар работает, подходящих ПК за текущий прогон не найдено.',
      '',
      `Просмотрено лотов: ${viewed}`,
      `NEW: ${newCount}`,
      `PRICE_DROP: ${priceDropCount}`,
      `Лотов в состоянии: ${Object.keys(state.items).length}`,
      `Последняя находка: ${state.lastFindAt || 'нет записи'}`,
      '',
      'Топ-5 причин отбраковки:',
      ...(topReasons.length ? topReasons.map(([reason, count], index) => `${index + 1}. ${reason}: ${count}`) : ['Нет отбракованных лотов']),
    ].join('\n'),
  };
}

function buildLotBlock(candidate, index) {
  const specs = candidate.specs || {};
  const flags = [
    candidate.cpuCheck ? 'CPU: CHECK' : null,
    candidate.ramCheck ? 'RAM: CHECK' : null,
    candidate.ssdCheck ? 'SSD: CHECK' : null,
    candidate.cudaNo ? 'CUDA: NO' : null,
    candidate.topTier && candidate.total > 13000 ? 'TOP_TIER' : null,
    candidate.priceSuspicious ? 'PRICE_SUSPICIOUS' : null,
    candidate.intel1314Check ? 'INTEL_1314_CHECK' : null,
  ].filter(Boolean);
  const aiClass = candidate.aiReady ? 'READY' : candidate.aiOk ? 'OK' : 'NO';
  return [
    `=== PC #${index + 1} ===`,
    `FINN_CODE: ${candidate.finn_code}`,
    `URL: ${candidate.url}`,
    candidate.status === 'PRICE_DROP'
      ? `STATUS: PRICE_DROP ${candidate.previous_price} kr -> ${candidate.price} kr`
      : 'STATUS: NEW',
    `TIER: ${candidate.tier || 'AM5'}`,
    `AI: ${aiClass}`,
    ...(candidate.upgradeRam ? ['UPGRADE_RAM: YES — 16 GB, докупить до 32+ ГБ (топ-начинка, единственный компромисс)'] : []),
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
  const tierOrder = { AM5: 0, BEST_IN_BUDGET: 1, VALUE: 2 };
  const aiRank = (candidate) => candidate.aiReady ? 2 : candidate.aiOk ? 1 : 0;
  const ordered = [...candidates].sort((a, b) => aiRank(b) - aiRank(a) || (tierOrder[a.tier] ?? 99) - (tierOrder[b.tier] ?? 99));
  const aiReadyCount = candidates.filter((candidate) => candidate.aiReady).length;
  const countLabel = aiReadyCount > 0 ? `${candidates.length} шт., AI_READY: ${aiReadyCount}` : `${candidates.length} шт.`;
  return {
    subject: `[FINN-PC-RADAR] Новые ПК (${countLabel}) — ${osloTimestamp()}`,
    text: ordered.map(buildLotBlock).join('\n\n\n'),
  };
}

async function sendPcMessage({ subject, text }) {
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

export async function sendPcBatch(candidates) {
  return sendPcMessage(buildPcEmail(candidates));
}

export async function sendPcDigest(stats) {
  return sendPcMessage(buildPcDigest(stats));
}
