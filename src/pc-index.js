import path from 'node:path';
import { pcConfig, pcListingUrl, validatePcMailConfig } from './pc-config.js';
import { createStateStore, classify, register, prune } from './state.js';
import { fetchPage, parseListingPage, parseAdPage, randomCardDelay } from './scraper.js';
import { pcPrefilter, pcPostfilter } from './pc-filter.js';
import { sendPcBatch, sendPcDigest, buildPcEmail, buildPcDigest, osloDateTime, shouldSendDailyDigest } from './pc-mailer.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const store = createStateStore(path.resolve(process.cwd(), 'data', 'seen_pc.json'), 'seen_pc.json');

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function increment(counters, reason) {
  counters[reason] = (counters[reason] || 0) + 1;
}

async function runPcPipeline() {
  const state = store.loadState({ dryRun: pcConfig.dryRun });
  const nowIso = new Date().toISOString();
  const removed = prune(state, pcConfig.maxSeenAgeDays);
  if (removed > 0) log(`Prune seen_pc.json: удалено ${removed} записей старше ${pcConfig.maxSeenAgeDays} дн.`);

  // Этап 1: две свежие страницы категории Stasjonær PC.
  const allLots = [];
  for (let page = 1; page <= pcConfig.listingPages; page++) {
    const url = pcListingUrl(page);
    log(`PC-лента: ${url}`);
    try {
      const html = await fetchPage(url);
      const lots = parseListingPage(html);
      log(`  страница ${page}: ${lots.length} лотов`);
      if (lots.length === 0) log(`  страница ${page}: лоты не найдены — возможна блокировка или изменение разметки`);
      allLots.push(...lots);
    } catch (err) {
      log(`  страница ${page}: ОШИБКА — ${err.message} (пропускаем)`);
    }
    if (page < pcConfig.listingPages) await sleep(randomCardDelay());
  }
  const unique = new Map();
  for (const lot of allLots) if (!unique.has(lot.finn_code)) unique.set(lot.finn_code, lot);
  const lots = [...unique.values()];
  log(`PC этап 1: уникальных лотов ${lots.length}`);

  // Этап 2: независимая дедупликация и PRICE_DROP >= 500 kr.
  const dropCounters = { UNKNOWN: 0, PRICE_DROP: 0, SKIP_SAME_PRICE: 0 };
  const afterDedup = [];
  for (const lot of lots) {
    if (!Number.isFinite(lot.price)) {
      if (!state.items[lot.finn_code]) {
        afterDedup.push({ ...lot, status: 'NEW', previous_price: null });
        dropCounters.UNKNOWN++;
      } else dropCounters.SKIP_SAME_PRICE++;
      continue;
    }
    const { verdict, previousPrice } = classify(state, lot.finn_code, lot.price, pcConfig.priceDropThreshold);
    increment(dropCounters, verdict);
    if (verdict === 'SKIP_SAME_PRICE') continue;
    afterDedup.push({ ...lot, status: verdict === 'PRICE_DROP' ? 'PRICE_DROP' : 'NEW', previous_price: previousPrice });
  }
  log(`PC этап 2: NEW=${dropCounters.UNKNOWN}, PRICE_DROP=${dropCounters.PRICE_DROP}, SKIP_SAME_PRICE=${dropCounters.SKIP_SAME_PRICE}`);

  // Этап 3: дешёвый пре-фильтр по ленте.
  const preCounters = {};
  const prePassed = [];
  for (const lot of afterDedup) {
    const result = pcPrefilter(lot, pcConfig);
    increment(preCounters, result.reason);
    log(`PC DIAG ${lot.status} ${lot.finn_code}: ${result.pass ? `PASS (${result.reason})` : result.reason}; ${lot.title}; ${lot.url}`);
    if (result.pass) prePassed.push({ ...lot, titleReview: Boolean(result.titleReview) });
  }
  log(`PC этап 3: пре-фильтр пропустил ${prePassed.length}; причины: ${JSON.stringify(preCounters)}`);
  if (prePassed.length > pcConfig.cardsMax) log(`PC: лимит карточек ${pcConfig.cardsMax}, остальные останутся необработанными`);

  // Этап 4: полная карточка, спеки, итоговый бюджет и жёсткие PC-фильтры.
  const candidates = [];
  const postCounters = {};
  let emailSent = false;
  try {
    for (const lot of prePassed.slice(0, pcConfig.cardsMax)) {
      try {
        await sleep(randomCardDelay());
        const html = await fetchPage(lot.url);
        const ad = parseAdPage(html, lot.url);
        const finalPrice = ad.price ?? lot.price;
        register(state, lot.finn_code, finalPrice, nowIso);
        const post = pcPostfilter(ad, lot, pcConfig);
        increment(postCounters, post.reason);
        if (!post.pass) {
          log(`  PC ${lot.finn_code}: отсеян (${post.reason})`);
          continue;
        }
        candidates.push({
          ...lot,
          price: finalPrice,
          title: ad.title || lot.title,
          location: ad.location || lot.location,
          published_at: ad.published_at || lot.published_at,
          shipping_info: ad.shipping_info,
          total: post.total,
          tier: post.tier,
          gpuClass: post.gpuClass,
          cs2Beast: post.cs2Beast,
          multitaskPro: post.multitaskPro,
          dreamBuild: post.dreamBuild,
          review: post.mode === 'review',
          ideal: post.ideal,
          reviewReasons: post.reviewReasons,
          reviewWarning: post.reviewWarning,
          priceSuspicious: post.priceSuspicious,
          upgradeRam: post.upgradeRam,
          topTier: post.topTier,
          cpuCheck: post.cpuCheck,
          ramCheck: post.ramCheck,
          ssdCheck: post.ssdCheck,
          intel1314Check: post.intel1314Check,
          specs: post.specs,
          ad,
        });
        log(`  PC ${lot.finn_code}: ${post.mode === 'review' ? `REVIEW [${post.reviewReasons.join(', ')}]` : `OK [${post.tier}]`}, итог ${post.total} kr${post.topTier && post.total > 13000 ? ', TOP_TIER' : ''}`);
      } catch (err) {
        log(`  PC ${lot.finn_code}: ОШИБКА — ${err.message} (карточка пропущена)`);
      }
    }
    const tierCounters = { AM5: 0, BEST_IN_BUDGET: 0, VALUE: 0 };
    for (const candidate of candidates.filter((item) => !item.review)) increment(tierCounters, candidate.tier);
    const mainCount = candidates.filter((candidate) => !candidate.review).length;
    const reviewCount = candidates.length - mainCount;
    log(`PC тиры основных: AM5=${tierCounters.AM5}, BEST_IN_BUDGET=${tierCounters.BEST_IN_BUDGET}, VALUE=${tierCounters.VALUE}`);
    log(`PC этап 4: кандидатов ${candidates.length} (основных ${mainCount}, на оценку ${reviewCount}); причины пост-фильтра: ${JSON.stringify(postCounters)}`);

    const oslo = osloDateTime();
    const digestDue = shouldSendDailyDigest({
      candidatesCount: candidates.length,
      state,
      enabled: pcConfig.dailyDigest,
      digestHour: pcConfig.digestHour,
    });
    const rejectionCounters = { ...preCounters };
    for (const [reason, count] of Object.entries(postCounters)) increment(rejectionCounters, reason);
    const digestStats = {
      date: oslo.date,
      viewed: lots.length,
      newCount: dropCounters.UNKNOWN,
      priceDropCount: dropCounters.PRICE_DROP,
      rejectionCounters,
      state,
    };
    if (!pcConfig.dryRun && candidates.length > 0) state.lastFindAt = nowIso;

    if (!pcConfig.dryRun) {
      store.saveState(state);
      log(`PC-состояние сохранено: ${Object.keys(state.items).length} записей в data/seen_pc.json`);
    } else log('DRY_RUN: состояние data/seen_pc.json не изменено.');

    if (candidates.length === 0 && !digestDue) {
      log(`[FINN-PC-RADAR] 0 кандидатов — письмо не отправлено. Дайджест не требуется (Oslo ${oslo.date}, час ${oslo.hour}).`);
    } else if (pcConfig.dryRun) {
      const { subject, text } = candidates.length > 0 ? buildPcEmail(candidates) : buildPcDigest(digestStats);
      log(`DRY_RUN: ${candidates.length > 0 ? 'письмо' : 'дайджест'} не отправлен. Subject: ${subject}`);
      console.log('\n----- PC ПИСЬМО (dry-run) -----\n');
      console.log(text);
      console.log('\n----- КОНЕЦ PC ПИСЬМА -----');
    } else if (!pcConfig.enableEmail) {
      log('ENABLE_EMAIL !== true — PC-письмо не отправляется.');
    } else {
      const missing = validatePcMailConfig();
      if (missing.length > 0) log(`PC-почта не настроена (отсутствуют: ${missing.join(', ')}) — отправка пропущена.`);
      else {
        const subject = candidates.length > 0 ? await sendPcBatch(candidates) : await sendPcDigest(digestStats);
        state.lastDigestDate = oslo.date;
        emailSent = true;
        log(`${candidates.length > 0 ? 'Письмо отправлено' : 'Дайджест отправлен'}: ${subject}`);
      }
    }
  } finally {
    if (!pcConfig.dryRun) {
      try {
        store.saveState(state);
      } catch (err) {
        log(`Не удалось сохранить PC-состояние: ${err.message}`);
      }
    }
  }
  log(`PC итог: кандидатов ${candidates.length} (основных ${candidates.filter((candidate) => !candidate.review).length}, на оценку ${candidates.filter((candidate) => candidate.review).length}), письмо отправлено — ${emailSent}`);
}

runPcPipeline().catch((err) => {
  console.error('ФАТАЛЬНАЯ ОШИБКА PC-радара:', err);
  process.exitCode = 1;
});
