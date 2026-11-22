import { config, listingUrl, adUrl, validateMailConfig } from './config.js';
import { loadState, saveState, classify, register, prune } from './state.js';
import { fetchPage, parseListingPage, parseAdPage, randomCardDelay } from './scraper.js';
import { prefilter, postfilter } from './prefilter.js';
import { sendBatch, buildEmail } from './mailer.js';
import { auditCandidates } from './auditor.js';
import { postDiscord, buildDealPayload } from './discord.js';
import { refreshActiveDeals, appendDeals, commitActiveDeals } from './active_deals.js';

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

/**
 * Режим --test-code + --dry-run: полный офлайн-прогон пайплайна
 * (пре-фильтр → пост-фильтр → аудитор → Discord/active_deals) по одной карточке.
 * Ничего никуда не отправляется — только печать payload'ов.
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

  const candidates = [{ ...lot, shipping_info: ad.shipping_info, ad }];
  const { deals } = await auditCandidates(candidates, log);
  await publishDeals(deals);
}

/** Этапы 5–6: аудированные сделки → Discord → active_deals (или печать в dry-run). */
async function publishDeals(deals) {
  if (!deals || deals.length === 0) {
    log('0 сделок после аудита — в Discord ничего не отправляется.');
    return;
  }
  if (config.dryRun) {
    for (const deal of deals) {
      console.log(`\n----- DISCORD PAYLOAD ${deal.finn_code} (dry-run) -----`);
      console.log(JSON.stringify(buildDealPayload(deal), null, 2));
      console.log(`----- АКТИВНАЯ СДЕЛКА ${deal.finn_code} (dry-run) -----`);
      console.log(
        JSON.stringify(
          {
            finn_code: deal.finn_code,
            url: deal.url,
            discord_message_id: null,
            price_nok: deal.price_nok,
            segment: deal.segment,
            verdict: deal.verdict,
            specs_line: deal.specs_line,
            haggle_nok: deal.haggle_nok,
            summary: deal.summary,
            message_no: deal.message_no,
            message_ru: deal.message_ru,
            published_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    }
    // в dry-run запись сохраняем локально (для проверки), но ничего не отправляем
    appendDeals(deals, null, { dryRun: true });
    log('DRY_RUN: сообщения Discord не отправлены, git-коммит пропущен.');
    return;
  }
  const messageIds = new Map();
  for (const deal of deals) {
    try {
      const id = await postDiscord(deal);
      messageIds.set(String(deal.finn_code), id);
      log(`Discord: опубликован ${deal.finn_code} (message_id=${id ?? 'n/a'})`);
    } catch (err) {
      log(`Discord: ошибка публикации ${deal.finn_code} — ${err.message}`);
    }
  }
  // храним только реально опубликованные (с message_id)
  const published = deals.filter((d) => messageIds.get(String(d.finn_code)));
  if (published.length > 0) {
    const appended = appendDeals(published, messageIds);
    if (appended) await commitActiveDeals({ log });
  }
}

async function runPipeline() {
  // --- Этап 0: refresh активных сделок (проданные/резерв → удалить, скидка → PRICE_DROP) ---
  try {
    const dealsChanged = await refreshActiveDeals({ dryRun: config.dryRun, log });
    if (dealsChanged && !config.dryRun) await commitActiveDeals({ log });
  } catch (err) {
    log(`Этап 0 (active_deals): ОШИБКА — ${err.message} (продолжаем прогон)`);
  }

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

  // --- Этап 5: почта (ДО аудита: не зависит от Gemini и уходит даже если аудит сгорит по тайм-бюджету) ---
  if (!config.enableEmail) {
    log('ENABLE_EMAIL !== true — почта не отправляется.');
  } else if (candidates.length === 0) {
    log('0 кандидатов — письмо не отправляется.');
  } else if (config.dryRun) {
    const { subject, text } = buildEmail(candidates);
    log(`DRY_RUN: письмо не отправлено. Subject: ${subject}`);
    console.log('\n----- ПИСЬМО (dry-run) -----\n');
    console.log(text);
    console.log('\n----- КОНЕЦ ПИСЬМА -----');
  } else {
    const missing = validateMailConfig();
    if (missing.length > 0) {
      log(`Почта не настроена (отсутствуют: ${missing.join(', ')}) — отправка пропущена.`);
    } else {
      const subject = await sendBatch(candidates);
      log(`Письмо отправлено: ${subject}`);
    }
  }

  if (candidates.length === 0) {
    log('0 кандидатов — в Discord ничего не отправляется.');
    return;
  }

  // --- Этап 6: аудит (Gemini) → Discord → active_deals; тайм-бюджет 5.5 мин ---
  const auditDeadline = Date.now() + 5.5 * 60 * 1000;
  const { deals, failedCodes } = await auditCandidates(candidates, log, { deadline: auditDeadline });
  log(`Этап 6: аудит пропустил ${deals.length} из ${candidates.length} кандидатов.`);
  await publishDeals(deals);

  // лоты, чей батч упал по вине инфраструктуры Gemini (не по решению аудита),
  // возвращаем в очередь: снимаем регистрацию, следующий прогон переаудирует их как NEW
  if (failedCodes.length > 0) {
    let requeued = 0;
    for (const code of failedCodes) {
      if (state.items[code]) {
        delete state.items[code];
        requeued++;
      }
    }
    if (requeued > 0) {
      saveState(state);
      log(`аудит-очередь: ${requeued} лотов возвращены на переаудит (коды: ${failedCodes.join(', ')})`);
    }
  }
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
