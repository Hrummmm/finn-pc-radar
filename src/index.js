import { config, listingUrl, brandSearchUrl, adUrl, validateMailConfig, BRAND_QUERIES } from './config.js';
import { loadState, saveState, classify, register, prune } from './state.js';
import { fetchPage, parseListingPage, parseAdPage, randomCardDelay } from './scraper.js';
import { prefilter, postfilter } from './prefilter.js';
import { sendBatch, buildEmail } from './mailer.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Защита от раздува прогона: сколько карточек максимум скачиваем за прогон
const CARDS_MAX = Number.parseInt(process.env.CARDS_MAX || '120', 10);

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

/**
 * Режим --test-code + --dry-run: полный офлайн-прогон пайплайна
 * (пре-фильтр → пост-фильтр) по одной карточке. Ничего никуда не отправляется.
 */
async function runTestCodePipeline(code) {
  if (!code || !/^\d{6,}$/.test(code)) {
    throw new Error(`--test-code требует финн-код из 6+ цифр, получено: ${JSON.stringify(code)}`);
  }
  const url = adUrl(code);
  log(`DRY-RUN прогон по карточке: ${url}`);
  const html = await fetchPage(url);
  const ad = parseAdPage(html, url);
  const lot = {
    finn_code: code,
    title: ad.title,
    price: ad.price,
    url,
    location: ad.location,
    published_at: ad.published_at,
  };

  const pre = prefilter(lot, config);
  log(`пре-фильтр: ${JSON.stringify(pre)}`);
  if (!pre.pass) return;
  const post = postfilter(ad, lot, config);
  log(`пост-фильтр: ${JSON.stringify(post)}`);
  if (!post.pass) return;

  const candidates = [{ ...lot, ...post, ad }];
  const { subject, text } = buildEmail(candidates);
  log(`DRY_RUN: письмо не отправлено. Subject: ${subject}`);
  console.log('\n----- ПИСЬМО (dry-run) -----\n');
  console.log(text);
  console.log('\n----- КОНЕЦ ПИСЬМА -----');
}

async function runPipeline() {
  const state = loadState({ dryRun: config.dryRun });
  const nowIso = new Date().toISOString();
  const removed = prune(state, config.maxSeenAgeDays);
  if (removed > 0) log(`Prune seen_chairs.json: удалено ${removed} записей старше ${config.maxSeenAgeDays} дн.`);

  // --- Этап 1: сбор ленты: свежие страницы категории + брендовые проходы ---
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
  for (const q of BRAND_QUERIES) {
    const url = brandSearchUrl(q);
    log(`Брендовый проход: ${url}`);
    try {
      const html = await fetchPage(url);
      const lots = parseListingPage(html);
      log(`  q=${q}: ${lots.length} лотов`);
      allLots.push(...lots);
    } catch (err) {
      log(`  q=${q}: ОШИБКА — ${err.message}`);
    }
  }
  // Дедупликация по finn_code (Map: первое вхождение побеждает)
  const unique = new Map();
  for (const lot of allLots) if (!unique.has(lot.finn_code)) unique.set(lot.finn_code, lot);
  const lots = [...unique.values()];
  log(`Этап 1: всего уникальных лотов в ленте: ${lots.length}`);

  // --- Этап 2: дедупликация по состоянию и трекинг снижения цены ---
  const dropCounters = { UNKNOWN: 0, PRICE_DROP: 0, SKIP_SAME_PRICE: 0 };
  const afterDedup = [];
  for (const lot of lots) {
    if (lot.price === null) {
      // «Gis bort» без цены: NEW, если кода нет в состоянии; цену-трекинг невозможен
      if (!state.items[lot.finn_code]) {
        afterDedup.push({ ...lot, status: 'NEW', previous_price: null });
        dropCounters.UNKNOWN++;
      } else {
        dropCounters.SKIP_SAME_PRICE++;
      }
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

  // --- Этап 3: пре-фильтр по данным ленты ---
  const preCounters = {};
  const prePassed = [];
  for (const lot of afterDedup) {
    const res = prefilter(lot, config);
    preCounters[res.reason] = (preCounters[res.reason] || 0) + 1;
    if (res.pass) {
      prePassed.push({ ...lot, brandMatch: res.brandMatch ?? null, tier: res.tier ?? null });
    }
  }
  log(`Этап 3: пре-фильтр пропустил ${prePassed.length}, отброшено по причинам: ${JSON.stringify(preCounters)}`);
  if (prePassed.length > CARDS_MAX) {
    log(`ВНИМАНИЕ: кандидатов ${prePassed.length} > CARDS_MAX=${CARDS_MAX} — докачиваем только первые ${CARDS_MAX}`);
  }

  // --- Этап 4: карточки + пост-фильтр; регистрация ВСЕХ скачанных карточек ---
  const candidates = [];
  const postCounters = {};
  let emailSent = false;

  try {
    for (const lot of prePassed.slice(0, CARDS_MAX)) {
      try {
        await sleep(randomCardDelay());
        const html = await fetchPage(lot.url);
        const ad = parseAdPage(html, lot.url);
        const finalPrice = ad.price ?? lot.price;

        // Регистрируем ВСЕ скачанные карточки — в том числе отсеянные пост-фильтром,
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
          brandMatch: post.brandMatch,
          tier: post.tier,
          headrest: post.headrest,
          armrests: post.armrests,
          shippingLabel: post.shippingLabel,
          ad,
        });
        log(`  карточка ${lot.finn_code}: OK (${(ad.title || '').slice(0, 60)}…)`);
      } catch (err) {
        log(`  карточка ${lot.finn_code}: ОШИБКА — ${err.message} (пропускаем)`);
      }
    }
    if (Object.keys(postCounters).length > 0) {
      log(`Пост-фильтр отброшено: ${JSON.stringify(postCounters)}`);
    }

    // Dry-run строго read-only; в обычном режиме фиксируем регистрации до почты.
    if (!config.dryRun) {
      saveState(state);
      log(`Состояние сохранено: ${Object.keys(state.items).length} записей в data/seen_chairs.json`);
    } else {
      log('DRY_RUN: состояние data/seen_chairs.json не изменено.');
    }

    // --- Этап 5: почта (единственный канал отчётов; Discord/Gemini отключены) ---
    if (candidates.length === 0) {
      log('0 кандидатов — письмо не отправляется.');
    } else if (config.dryRun) {
      const { subject, text } = buildEmail(candidates);
      log(`DRY_RUN: письмо не отправлено. Subject: ${subject}`);
      console.log('\n----- ПИСЬМО (dry-run) -----\n');
      console.log(text);
      console.log('\n----- КОНЕЦ ПИСЬМА -----');
    } else if (!config.enableEmail) {
      log('ENABLE_EMAIL !== true — почта не отправляется.');
    } else {
      const missing = validateMailConfig();
      if (missing.length > 0) {
        log(`Почта не настроена (отсутствуют: ${missing.join(', ')}) — отправка пропущена.`);
      } else {
        const subject = await sendBatch(candidates);
        emailSent = true;
        log(`Письмо отправлено: ${subject}`);
      }
    }
  } finally {
    if (!config.dryRun) {
      try {
        saveState(state);
      } catch (err) {
        log(`Не удалось сохранить состояние: ${err.message}`);
      }
    }
  }

  log(`Итог прогона: кандидатов в письме — ${candidates.length}, письмо отправлено — ${emailSent}`);
}

async function main() {
  const args = process.argv.slice(2);
  const testIdx = args.indexOf('--test-code');
  try {
    if (testIdx !== -1) {
      if (config.dryRun) await runTestCodePipeline(args[testIdx + 1]);
      else await runTestCode(args[testIdx + 1]);
    } else {
      await runPipeline();
    }
  } catch (err) {
    console.error('ФАТАЛЬНАЯ ОШИБКА:', err);
    process.exitCode = 1;
  }
}

main();
