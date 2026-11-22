import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { checkAdStatus } from './scraper.js';
import { computeTotal, computeHaggle } from './pricing.js';
import { updateDiscordMessage, deleteDiscordMessage, buildDealPayload } from './discord.js';
import { config } from './config.js';

const DEALS_PATH = path.resolve(process.cwd(), 'data', 'active_deals.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => Math.floor(Math.random() * ms);

export function loadDeals() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DEALS_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((d) => d && typeof d === 'object' && d.finn_code) : [];
  } catch {
    return []; // файла нет или битый — стартуем пустым
  }
}

export function saveDeals(deals) {
  fs.mkdirSync(path.dirname(DEALS_PATH), { recursive: true });
  const tmp = DEALS_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(deals, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, DEALS_PATH);
}

/**
 * Задача 2: проверка активных сделок в НАЧАЛЕ каждого прогона.
 * - active===false (SOLD/RESERVED/DELETED) → удалить сообщение из Discord + запись.
 * - active===true и цена изменилась → пересчитать haggle_nok, отредактировать
 *   сообщение с пометкой «📉 PRICE_DROP (было X → стало Y)», обновить запись.
 * Возвращает true, если файл изменился (для git-коммита).
 */
export async function refreshActiveDeals({ dryRun = false, log = console.log } = {}) {
  let deals = loadDeals();
  if (deals.length === 0) return false;
  if (!config.discordWebhookUrl) {
    log('active_deals: DISCORD_WEBHOOK_URL не задан — refresh пропущен.');
    return false;
  }

  let changed = false;
  const kept = [];
  for (const deal of deals) {
    await sleep(1500 + jitter(500)); // бережём сайт: 1.5–2 с между запросами
    let status;
    try {
      status = await checkAdStatus(deal.url);
    } catch (err) {
      log(`active_deals ${deal.finn_code}: ошибка проверки — ${err.message} (запись сохранена)`);
      kept.push(deal);
      continue;
    }

    if (!status.active) {
      log(`active_deals ${deal.finn_code}: ${status.reason} — сделка закрыта`);
      if (deal.discord_message_id && !dryRun) {
        try {
          await deleteDiscordMessage(deal.discord_message_id);
        } catch (err) {
          log(`active_deals ${deal.finn_code}: не удалось удалить сообщение Discord — ${err.message}`);
        }
      }
      changed = true;
      continue; // запись не сохраняем
    }

    if (Number.isFinite(status.price) && status.price !== deal.price_nok) {
      const priceDrop = { old: deal.price_nok, new: status.price };
      const total = computeTotal(status.price, status.shipping_info ?? deal.shipping_info);
      const updated = {
        ...deal,
        price_nok: status.price,
        total_nok: total,
        haggle_nok: computeHaggle(total, deal.published_at),
        updated_at: new Date().toISOString(),
      };
      log(`active_deals ${deal.finn_code}: PRICE_DROP ${priceDrop.old} → ${priceDrop.new}`);
      if (!dryRun && deal.discord_message_id) {
        try {
          // title не храним в записи (схема Задачи 2), но в embed для PATCH нужен
          await updateDiscordMessage(deal.discord_message_id, { ...updated, title: status.title || deal.title }, { priceDrop });
        } catch (err) {
          log(`active_deals ${deal.finn_code}: не удалось обновить сообщение Discord — ${err.message}`);
        }
      } else if (dryRun) {
        log(`DRY_RUN: PATCH Discord для ${deal.finn_code} не отправлен.`);
        console.log(JSON.stringify(buildDealPayload({ ...updated, title: status.title || deal.title }, { priceDrop }), null, 2));
      }
      kept.push(updated);
      changed = true;
      continue;
    }

    kept.push(deal);
  }

  if (changed) saveDeals(kept);
  return changed;
}

/**
 * Добавить/обновить записи опубликованных сделок. messageIds: Map(finn_code → id|null).
 */
export function appendDeals(deals, messageIds, { dryRun = false } = {}) {
  if (deals.length === 0) return false;
  const existing = loadDeals();
  const byCode = new Map(existing.map((d) => [String(d.finn_code), d]));
  const nowIso = new Date().toISOString();
  for (const deal of deals) {
    byCode.set(String(deal.finn_code), {
      finn_code: deal.finn_code,
      url: deal.url,
      discord_message_id: messageIds?.get(String(deal.finn_code)) ?? null,
      price_nok: deal.price_nok,
      segment: deal.segment,
      verdict: deal.verdict,
      specs_line: deal.specs_line,
      haggle_nok: deal.haggle_nok,
      summary: deal.summary,
      message_no: deal.message_no,
      message_ru: deal.message_ru,
      published_at: deal.published_at ?? nowIso,
      updated_at: nowIso,
    });
  }
  saveDeals([...byCode.values()]);
  return true;
}

function execGit(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: process.cwd(), timeout: 60000 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else resolve(stdout);
    });
  });
}

/**
 * Задача 2: коммит active_deals.json ИЗ КОДА (workflow коммитит только seen.json).
 * Токен — env GITHUB_TOKEN (permissions contents: write), remote настроен checkout'ом.
 * Обёрнуто в try/catch: падение пуша НЕ роняет прогон — данные уже в файле
 * и попадут в следующий auto-commit заодно с seen.json.
 */
export async function commitActiveDeals({ log = console.log } = {}) {
  try {
    await execGit(['add', 'data/active_deals.json']);
    try {
      await execGit(['commit', '-m', 'chore: update active_deals [skip ci]', '--', 'data/active_deals.json']);
    } catch (err) {
      log(`active_deals: коммит не создан (${String(err.stderr || err.message).trim()}) — пуш не нужен.`);
      return false;
    }
    try {
      await execGit(['pull', '--rebase']);
      await execGit(['push']);
      log('active_deals: изменения закоммичены и запушены.');
      return true;
    } catch (err) {
      log(`active_deals: push провален (${String(err.stderr || err.message).trim()}) — прогон НЕ прерван.`);
      return false;
    }
  } catch (err) {
    log(`active_deals: git-коммит пропущен (${err.message}) — прогон НЕ прерван.`);
    return false;
  }
}
