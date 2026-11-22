import { config } from './config.js';
import { computeTotal, computeHaggle } from './pricing.js';

const GEMINI_URL = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

/**
 * Fallback-цепочка моделей: сначала config.geminiModel, затем по очереди ниже.
 * 404 на generateContent (модель недоступна, напр. «no longer available») →
 * без backoff-ретраев сразу пробуем следующую модель.
 */
const MODEL_FALLBACKS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash'];

function modelChain() {
  return [...new Set([config.geminiModel, ...MODEL_FALLBACKS].filter(Boolean))];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Системные правила аудитора. Жёстко фиксируют бюджеты, авто-баны,
 * анти-галлюцинацию ([?] + needs_check) и шаблон норвежского сообщения.
 */
const SYSTEM_INSTRUCTION = `Ты — эксперт по покупке б/у игровых ПК на Finn.no (Норвегия). Аудируй объявления и верни СТРОГО JSON.

БЮДЖЕТ ДО 15 000 NOK (итог = цена + 600 kr если не «Gratis frakt»):
- GPU 12–16+ GB VRAM; 8 GB (напр. 3070/3070 Ti) — ТОЛЬКО если итог ≤ 9 000 и не OEM.
- Адекватный CPU, приоритет 32 GB RAM, 1 TB SSD, БП 650W+.

СУПЕР-ТОП 15 001–20 000: СТРОГО AM5 + 32–64 GB DDR5 + Ryzen 7 7700/9700X/7800X3D/9800X3D +
RTX 4070 Ti/Ti Super/5070/5070 Ti/RX 9070/9070 XT/7900 XT/XTX + 1–2 TB NVMe + БП 750W+.
Пропускаешь только аномалии на 6 000–10 000+ kr дешевле новых.

АВТО-БАН (отсеять, не включать в выход):
- OEM: HP Omen/Pavilion/Victus, MSI Infinite, Acer Predator/Nitro, Legion/LOQ, Dell/Alienware (кроме −40% + чек kvittering).
- Перекупские сборки: A620 + базовый БП + 2×8 DDR5.
- 8 GB GPU дороже 9 000. AM4/DDR4 дороже 10 500 (кроме 5800X3D+3090/4070 Ti/4080 + 32 GB ≤ 12 000).
- 2×8 GB DDR5 дороже 11 500. Intel 13/14 поколения без kvittering и подтверждённого обновления BIOS.
- Объявления без CPU/GPU в спецификациях.

АНТИ-ГАЛЛЮЦИНАЦИЯ: не выдумывай. Неизвестные мать/БП/RAM/чек → ставь [?] и needs_check: true.
ТОРГ (haggle_nok): 5–12% от итоговой цены (до 15% если висит > 3 недель).

ВХОД: JSON-массив кандидатов { finn_code, title, price, shipping_info, description, published_at, url }.
ВЫХОД: JSON-массив ТОЛЬКО прошедших лотов, объект:
{ finn_code, title, segment («До 15к»|«Супер-топ»), needs_check, specs_line (GPU/CPU/RAM/SSD одной строкой, [?] если неизвестно),
  price_nok, total_nok, haggle_nok, summary (1–2 предложения по-русски), verdict («Срочно брать»|«Стоит проверить»|«На грани»),
  message_no, message_ru }

message_no — строго по шаблону (норвежский):
«Hei! Fin PC. Er denne fortsatt til salgs, og er du åpen for å sende med Fiks ferdig? Lurer også på om det følger med kvittering på delene [+1 короткий вопрос про БП/мать, если не указаны]. Hadde {haggle_nok} kr + frakt vært aktuelt ved rask handel?»
message_ru — точный перевод message_no.`;

const NO_QUESTION_PSU = 'Hva slags strømforsyning sitter i den?';
const NO_QUESTION_MB = 'Hvilket hovedkort har den?';

/** Строгий шаблон норвежского сообщения (используется и в mock-режиме). */
export function buildMessageNo(haggleNok, { askPsu, askMb } = {}) {
  let q = '';
  if (askPsu) q = ` ${NO_QUESTION_PSU}`;
  else if (askMb) q = ` ${NO_QUESTION_MB}`;
  return (
    'Hei! Fin PC. Er denne fortsatt til salgs, og er du åpen for å sende med Fiks ferdig? ' +
    'Lurer også på om det følger med kvittering på delene.' +
    q +
    ` Hadde ${haggleNok} kr + frakt vært aktuelt ved rask handel?`
  );
}

export function buildMessageRu(haggleNok, { askPsu, askMb } = {}) {
  let q = '';
  if (askPsu) q = ' Какой блок питания стоит?';
  else if (askMb) q = ' Какая материнская плата?';
  return (
    'Привет! Отличный ПК. Он ещё продаётся, и вы готовы отправить через Fiks ferdig? ' +
    'Также интересно, есть ли чек на комплектующие.' +
    q +
    ` Было бы уместно ${haggleNok} kr + доставка при быстрой сделке?`
  );
}

/** Детерминированный фейк-ответ в той же схеме (AUDITOR_MOCK=1, офлайн-тест пайплайна). */
function mockAudit(candidates) {
  const deals = [];
  for (const c of candidates) {
    const total = computeTotal(c.price, c.shipping_info);
    if (!Number.isFinite(total)) continue;
    const segment = total <= 15000 ? 'До 15к' : 'Супер-топ';
    const haggle = computeHaggle(total, c.published_at);
    const text = `${c.title || ''}\n${c.description || ''}`.toLowerCase();
    const hasCpu = /ryzen|intel|core i[3579]\b/.test(text);
    const hasGpu = /rtx|rx\s?[6789]\d{3}|radeon|geforce/.test(text);
    if (!hasCpu || !hasGpu) continue; // авто-бан: нет CPU/GPU в спеках
    const gpu = /((?:rtx|gtx)\s?[0-9]{3,4}\s?(?:ti|super)?|rx\s?[0-9]{4}\s?(?:xt)?)/i.exec(text);
    const cpu = /(ryzen\s?[3579]\s?\d{4}[a-z]*|core\s?i[3579][-\s]?\d{4,5}[a-z]*)/i.exec(text);
    const ram = /(\d{2}\s?gb\s?(?:ddr[45])?)/i.exec(text);
    const unknownPsu = !/(strømforsyning|psu|power\s?supply|[5678]\d{2}\s?w)/i.test(text);
    const unknownMb = !/(hovedkort|motherboard|b[678]\d{0,2}[0-9m]|x670|x870|z[67]90)/i.test(text);
    const verdict = total <= 9000 ? 'Срочно брать' : total <= 12000 ? 'Стоит проверить' : 'На грани';
    deals.push({
      finn_code: c.finn_code,
      title: c.title,
      segment,
      needs_check: unknownPsu || unknownMb,
      specs_line: [gpu?.[1], cpu?.[1], ram?.[1], '1 TB SSD [?]'].filter(Boolean).join(' | '),
      price_nok: c.price,
      total_nok: total,
      haggle_nok: haggle,
      summary: `MOCK-аудит: ${gpu?.[1] || 'GPU [?]'} + ${cpu?.[1] || 'CPU [?]'} за ${total} kr итогом.`,
      verdict,
      message_no: buildMessageNo(haggle, { askPsu: unknownPsu, askMb: !unknownPsu && unknownMb }),
      message_ru: buildMessageRu(haggle, { askPsu: unknownPsu, askMb: !unknownPsu && unknownMb }),
    });
  }
  return deals;
}

/**
 * Один запрос к конкретной модели: до 3 попыток, бэкофф 2→4→8 с при 429/5xx
 * и при abort/таймауте (AbortError трактуем как retryable). Таймаут запроса 120 с.
 * 404 НЕ ретраится — выбрасывается сразу с err.status === 404.
 * Исчерпание попыток по 429/503 помечается err.retryExhausted = true —
 * вызывающий код переходит к СЛЕДУЕЙ модели цепочки, а не роняет батч.
 */
const GEMINI_TIMEOUT_MS = 120000;
const GEMINI_ATTEMPTS = 3;
const backoff = (attempt) => 2000 * 2 ** (attempt - 1); // 2s -> 4s -> 8s

async function callGeminiModel(model, batch, log) {
  const url = `${GEMINI_URL(model)}?key=${encodeURIComponent(config.geminiApiKey)}`;
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    contents: [{ parts: [{ text: JSON.stringify(batch) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  };
  let lastErr;
  for (let attempt = 1; attempt <= GEMINI_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.status === 404) {
        const err = new Error(`Gemini HTTP 404 (модель ${model} недоступна): ${(await res.text()).slice(0, 200)}`);
        err.status = 404;
        throw err;
      }
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        lastErr = new Error(`Gemini HTTP ${res.status}`);
        lastErr.status = res.status;
        if (res.status === 503) log(`Gemini перегружен (503), попытка ${attempt}/${GEMINI_ATTEMPTS} (модель ${model})`);
        if (attempt === GEMINI_ATTEMPTS) break;
        await sleep(backoff(attempt));
        continue;
      }
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const cleaned = text.replace(/```(?:json)?/gi, '').trim();
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed)) throw new Error('Gemini вернул не массив');
      return parsed;
    } catch (err) {
      if (err.status === 404) throw err; // не ретраим: переходим к следующей модели
      const isAbort = err.name === 'AbortError' || /aborted|timeout/i.test(err.message);
      if (isAbort) {
        lastErr = err;
        log(`таймаут ${GEMINI_TIMEOUT_MS / 1000} с, попытка ${attempt}/${GEMINI_ATTEMPTS}`);
        if (attempt === GEMINI_ATTEMPTS) break;
        await sleep(backoff(attempt));
        continue;
      }
      lastErr = err;
      if (attempt < GEMINI_ATTEMPTS && !/HTTP 4\d\d/.test(err.message)) {
        await sleep(backoff(attempt));
        continue;
      }
      break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Запрос с fallback-цепочкой моделей: 404 → следующая модель без backoff;
 * исчерпание попыток по 429/503 на одной модели → тоже следующая модель
 * (перегруз/квота часто специфичны для конкретной модели).
 * Батч считается проваленным только если упали ВСЕ модели цепочки.
 */
async function callGemini(batch, log) {
  const chain = modelChain();
  const modelErrs = [];
  for (const model of chain) {
    try {
      const rows = await callGeminiModel(model, batch, log);
      if (model !== chain[0]) log(`Gemini: fallback на модель ${model} сработал.`);
      return rows;
    } catch (err) {
      if (err.status === 404) {
        log(`Gemini: модель ${model} недоступна (404) — пробуем следующую.`);
        modelErrs.push(`${model}: 404`);
        continue;
      }
      if (err.status === 429 || err.status === 503) {
        log(`Gemini: модель ${model} перегружена (${err.status}) — пробуем следующую.`);
        modelErrs.push(`${model}: ${err.status}`);
        continue;
      }
      throw err; // прочие ошибки (сеть, 400) — сразу провал батча
    }
  }
  const err = new Error(`все модели перегружены/недоступны: ${modelErrs.join(', ')}`);
  err.allModelsExhausted = true;
  throw err;
}

/** Описание в prompt — не полное: до 3000 символов с пометкой при обрезке. */
function truncateDescription(desc) {
  const text = String(desc || '');
  return text.length > 3000 ? `${text.slice(0, 3000)}\n[усечено]` : text;
}

/**
 * Аудит кандидатов. Возвращает массив прошедших сделок (схема — см. SYSTEM_INSTRUCTION).
 * Нет ключа → лог и пустой массив (не падать). AUDITOR_MOCK=1 → детерминированный фейк.
 * Батчи до 3 лотов, пауза 2 с между запросами.
 */
export async function auditCandidates(candidates, log = console.log, { deadline } = {}) {
  if (candidates.length === 0) return [];
  const byCode = new Map(candidates.map((c) => [String(c.finn_code), c]));
  if (config.auditorMock) {
    log(`AUDITOR_MOCK=1: аудит ${candidates.length} лотов фейковым ответом.`);
    return {
      deals: mockAudit(candidates).map((d) => ({
        ...d,
        url: byCode.get(String(d.finn_code))?.url ?? '',
        published_at: byCode.get(String(d.finn_code))?.published_at ?? null,
      })),
      failedCodes: [],
    };
  }
  if (!config.geminiApiKey) {
    log('аудит пропущен: нет ключа GEMINI_API_KEY');
    return { deals: [], failedCodes: [] };
  }
  const deals = [];
  const failedCodes = [];
  for (let i = 0; i < candidates.length; i += 3) {
    if (deadline && Date.now() > deadline) {
      log(`аудит: тайм-бюджет исчерпан — оставшиеся ${candidates.length - i} лотов возвращаем в очередь переаудита`);
      failedCodes.push(...candidates.slice(i).map((c) => String(c.finn_code)));
      break;
    }
    const batchCandidates = candidates.slice(i, i + 3);
    const batch = batchCandidates.map((c) => ({
      finn_code: c.finn_code,
      title: c.title,
      price: c.price,
      shipping_info: c.shipping_info ?? null,
      description: truncateDescription(c.ad?.description),
      published_at: c.published_at ?? null,
      url: c.url,
    }));
    let rows;
    try {
      rows = await callGemini(batch, log);
    } catch (err) {
      log(`Gemini: батч ${Math.floor(i / 3) + 1} провален — ${err.message} (пропускаем батч)`);
      failedCodes.push(...batchCandidates.map((c) => String(c.finn_code)));
      continue;
    }
    for (const row of rows) {
      if (!row || !byCode.has(String(row.finn_code))) continue;
      const src = byCode.get(String(row.finn_code));
      deals.push({
        finn_code: src.finn_code,
        url: src.url,
        title: row.title || src.title,
        segment: row.segment === 'Супер-топ' ? 'Супер-топ' : 'До 15к',
        needs_check: Boolean(row.needs_check),
        specs_line: String(row.specs_line || '[?]'),
        price_nok: Number.isFinite(row.price_nok) ? row.price_nok : src.price,
        total_nok: Number.isFinite(row.total_nok) ? row.total_nok : computeTotal(src.price, src.shipping_info),
        haggle_nok: Number.isFinite(row.haggle_nok) ? row.haggle_nok : computeHaggle(src.price, src.published_at),
        summary: String(row.summary || ''),
        verdict: ['Срочно брать', 'Стоит проверить', 'На грани'].includes(row.verdict) ? row.verdict : 'Стоит проверить',
        message_no: String(row.message_no || ''),
        message_ru: String(row.message_ru || ''),
      });
    }
    if (i + 3 < candidates.length) await sleep(2000);
  }
  return { deals, failedCodes };
}
