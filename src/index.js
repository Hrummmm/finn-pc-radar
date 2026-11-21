import { config, listingUrl, adUrl, validateMailConfig } from './config.js';
import { loadState, saveState, classify, register, prune } from './state.js';
import { fetchPage, parseListingPage, parseAdPage, randomCardDelay } from './scraper.js';
import { prefilter, postfilter } from './prefilter.js';
import { sendBatch, buildEmail } from './mailer.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

/** Режим --test-code <N>: загрузить и распарсить одну карточку. */
async function runTestCode(code) {
  if (!code || !/^\d{6,}$/.test(code)) {
    throw new Error(`--test-code требует финн-код из 6+ цифр, получено: ${JSON.stringify(code)}`);
  }
  const url = adUrl(code);
  log(`Тестовый запрос карточки: ${url}`);
  const html = await fetchPage(url);
  const ad = parseAdPage(html, url);
  console.log(JSON.stringify(ad, null, 2));
}

async function runPipeline() {
  const state = loadState();
  const nowIso = new Date().toISOString();
  const removed = prune(state, config.maxSeenAgeDays);
  if (removed > 0) log(`Prune seen.json: удалено ${removed} записей старше ${config.maxSeenAgeDays} дн.`);

  // --- Этап 1: сбор ленты ---
  const allLots = [];
  for (let page = 1; page <= config.listingPages; page++) {
    const url = listingUrl(page);
    log(`Лента: ${url}`);
    try {
      const html = await fetchPage(url);
      const lots = parseListingPage(html);
      log(`  страница ${page}: ${lots.length} лотов`);
      allLots.push(...lots);
    } catch (err) {
      log(`  страница ${page}: ОШИБКА — ${err.message}`);
    }
  }
  const unique = new Map();
  for (const lot of allLots) if (!unique.has(lot.finn_code)) unique.set(lot.finn_code, lot);
  const lots = [...unique.values()];
  log(`Этап 1: всего уникальных лотов в ленте: ${lots.length}`);

  // --- Этап 2: дедупликация и трекинг скидок ---
  const dropCounters = { UNKNOWN: 0, PRICE_DROP: 0, SKIP_SAME_PRICE: 0 };
  const afterDedup = [];
  for (const lot of lots) {
    if (lot.price === null) {
      afterDedup.push({ ...lot, status: 'NEW', previous_price: null });
      dropCounters.UNKNOWN++;
      continue;
    }
    const { verdict, previousPrice } = classify(state, lot.finn_code, lot.price, config.priceDropThreshold);
    dropCounters[verdict]++;
    if (verdict === 'SKIP_SAME_PRICE') continue;
    afterDedup.push({
      ...lot,
      status: verdict === 'PRICE_DROP' ? 'PRICE_DROP' : 'NEW',
      previous_price: previousPrice,
    });
  }
  log(
    `Этап 2: NEW=${dropCounters.UNKNOWN}, PRICE_DROP=${dropCounters.PRICE_DROP}, ` +
      `SKIP_SAME_PRICE=${dropCounters.SKIP_SAME_PRICE}`,
  );

  // --- Этап 3: пре-фильтр ---
  const preCounters = {};
  const prePassed = [];
  for (const lot of afterDedup) {
    const { pass, reason } = prefilter(lot, config);
    preCounters[reason] = (preCounters[reason] || 0) + 1;
    if (pass) prePassed.push(lot);
  }
  log(`Этап 3: пре-фильтр пропустил ${prePassed.length}, отброшено по причинам: ${JSON.stringify(preCounters)}`);

  // --- Этап 4: карточки + пост-фильтр + письмо ---
  const candidates = [];
  const postCounters = {};
  for (const lot of prePassed) {
    try {
      await sleep(randomCardDelay());
      const html = await fetchPage(lot.url);
      const ad = parseAdPage(html, lot.url);
      const finalPrice = ad.price ?? lot.price;

      // регистрируем ВСЕ скачанные карточки — в том числе отсеянные пост-фильтром,
      // чтобы они не попадали в отчёт повторно при следующих прогонах
      register(state, lot.finn_code, finalPrice, nowIso);

      const post = postfilter(ad, lot, config);
      if (!post.pass) {
        postCounters[post.reason] = (postCounters[post.reason] || 0) + 1;
        log(`  карточка ${lot.finn_code}: отсеяна пост-фильтром (${post.reason})`);
        continue;
      }

      candidates.push({
        ...lot,
        price: finalPrice,
        title: ad.title || lot.title,
        location: ad.location || lot.location,
        published_at: ad.published_at || lot.published_at,
        shipping_info: ad.shipping_info,
        ad,
      });
      log(`  карточка ${lot.finn_code}: OK (${ad.title.slice(0, 60)}…)`);
    } catch (err) {
      log(`  карточка ${lot.finn_code}: ОШИБКА — ${err.message} (пропускаем)`);
    }
  }
  if (Object.keys(postCounters).length > 0) {
    log(`Пост-фильтр отброшено: ${JSON.stringify(postCounters)}`);
  }

  saveState(state);
  log(`Состояние сохранено: ${Object.keys(state.items).length} записей в data/seen.json`);

  if (candidates.length === 0) {
    log('0 кандидатов — письмо не отправляется.');
    return;
  }

  if (config.dryRun) {
    const { subject, text } = buildEmail(candidates);
    log(`DRY_RUN: письмо не отправлено. Subject: ${subject}`);
    console.log('\n----- ПИСЬМО (dry-run) -----\n');
    console.log(text);
    console.log('\n----- КОНЕЦ ПИСЬМА -----');
    return;
  }

  const missing = validateMailConfig();
  if (missing.length > 0) {
    log(
      `Почта не настроена (отсутствуют: ${missing.join(', ')}) — отправка пропущена. ` +
        'Парсинг и сохранение seen.json выполнены. Заполни .env или используй --dry-run.',
    );
    return;
  }

  const subject = await sendBatch(candidates);
  log(`Письмо отправлено: ${subject}`);
}

async function main() {
  const args = process.argv.slice(2);
  const testIdx = args.indexOf('--test-code');
  try {
    if (testIdx !== -1) {
      await runTestCode(args[testIdx + 1]);
    } else {
      await runPipeline();
    }
  } catch (err) {
    console.error('ФАТАЛЬНАЯ ОШИБКА:', err);
    process.exitCode = 1;
  }
}

main();
