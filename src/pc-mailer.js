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
    candidate.cs2Beast ? 'CS2_BEAST: YES' : null,
    candidate.topTier && candidate.total > 13000 ? 'TOP_TIER' : null,
    candidate.priceSuspicious ? 'PRICE_SUSPICIOUS' : null,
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
    `GPU_CLASS: ${candidate.gpuClass || (candidate.review ? 'REVIEW' : '[?]')}`,
    `MULTITASK_PRO: ${candidate.multitaskPro ? 'YES' : 'NO'}`,
    ...(candidate.review ? [
      'IDEAL: NO',
      `REVIEW_REASONS: ${(candidate.reviewReasons || []).join(', ')}`,
      `WARNING: ${candidate.reviewWarning || 'Требуется ручная проверка комплектации и состояния.'}`,
    ] : []),
    ...(candidate.dreamBuild ? ['DREAM_BUILD: YES'] : []),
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
  const gpuOrder = { S: 0, A: 1, B: 2 };
  const tierOrder = { AM5: 0, BEST_IN_BUDGET: 1, VALUE: 2 };
  const compare = (a, b) => Number(Boolean(b.dreamBuild)) - Number(Boolean(a.dreamBuild)) || (gpuOrder[a.gpuClass] ?? 99) - (gpuOrder[b.gpuClass] ?? 99) || (tierOrder[a.tier] ?? 99) - (tierOrder[b.tier] ?? 99);
  const main = candidates.filter((candidate) => !candidate.review).sort(compare);
  const review = candidates.filter((candidate) => candidate.review).sort(compare);
  const dreamCount = main.filter((candidate) => candidate.dreamBuild).length;
  const topGpuCount = main.filter((candidate) => candidate.gpuClass === 'S').length;
  const labels = [`${candidates.length} шт.`];
  if (dreamCount > 0) labels.push(`DREAM: ${dreamCount}`);
  if (topGpuCount > 0) labels.push(`TOP-GPU: ${topGpuCount}`);
  if (review.length > 0) labels.push(`НА ОЦЕНКУ: ${review.length}`);
  const sections = [];
  if (main.length > 0) sections.push(`${review.length ? '===== ОСНОВНЫЕ НАХОДКИ =====\n\n' : ''}${main.map(buildLotBlock).join('\n\n\n')}`);
  if (review.length > 0) sections.push(`${main.length === 0 ? 'ОСНОВНЫХ НАХОДОК: 0\n\n' : ''}===== НА ОЦЕНКУ =====\nПограничные варианты с одним мягким отклонением. Это не идеальные находки: читайте предупреждение и проверяйте комплектацию.\n\n${review.map(buildLotBlock).join('\n\n\n')}`);
  return {
    subject: `[FINN-PC-RADAR] Новые ПК (${labels.join(', ')}) — ${osloTimestamp()}`,
    text: sections.join('\n\n\n'),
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
