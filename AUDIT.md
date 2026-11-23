# AUDIT — Finn Chair Radar (переход с мониторинга игровых ПК)

Дата перехода: 2026-11-23. Репозиторий: `Hrummmm/finn-pc-radar` (ветка `main`).

## Что сделано

Радар перепрофилирован с мониторинга игровых стационарных ПК на мониторинг
**эргономичных офисных кресел** на Finn.no (категория «Kontorstoler»,
`product_category=2.78.5196.215`). Единственный канал отчётов — **Gmail**
(существующий модуль `src/mailer.js` на nodemailer). **Discord и Gemini-аудитор
выключены по умолчанию**: их код сохранён (`src/discord.js`, `src/auditor.js`,
`src/pricing.js`, `src/active_deals.js`), но пайплайн их не вызывает, секреты
из workflow не передаются. Письмо формируется из отфильтрованных кандидатов
без ИИ-аудита.

## Архитектура (по файлам)

| Файл | Назначение |
|---|---|
| `src/index.js` | Главный пайплайн: этапы 1–5, логирование, обработка ошибок без падения прогона, try/finally для сохранения состояния |
| `src/config.js` | Env-конфиги, дефолты, построители URL ленты / брендовых проходов / карточки, список `BRAND_QUERIES` |
| `src/scraper.js` | HTTP-слой Finn.no: retry с backoff при 429/5xx, парсинг ленты (`article.sf-search-ad`), парсинг карточки (JSON-LD + DOM), распознавание типа объявления (`sale` / `free` («Gis bort») / `wanted` («Ønskes kjøpt»)) |
| `src/prefilter.js` | Двухступенчатые жёсткие фильтры: `prefilter` (по данным ленты) и `postfilter` (по полному описанию карточки) |
| `src/mailer.js` | Формирование и отправка письма через Gmail (nodemailer) |
| `src/state.js` | Состояние дедупликации `data/seen_chairs.json`: атомарная запись (tmp + rename), чтение с бэкапом битого JSON |
| `src/discord.js`, `src/auditor.js`, `src/pricing.js`, `src/active_deals.js` | Неактивные модули прежней версии (ПК + Discord + Gemini). Сохранены в репо, из пайплайна не импортируются |

### Пайплайн (src/index.js)

1. **Этап 0 — состояние.** `loadState()` читает `data/seen_chairs.json` (битый
   JSON → бэкап + старт с пустым состоянием, без падения). `prune` удаляет
   записи старше `MAX_SEEN_AGE_DAYS`.
2. **Этап 1 — сбор ленты.** Первые `LISTING_PAGES` (дефолт 3) страниц категории
   `2.78.5196.215` с сортировкой `PUBLISHED_DESC` и `price_to=5000`, ПЛЮС
   брендовые проходы `q=` для `kinnarps`, `håg`, `savo`, `rh+logic`,
   `herman+miller`, `steelcase`, `malmstolen`. Дедупликация по `finn_code` (Map).
   «Ønskes kjøpt» помечается `ad_type: 'wanted'` и режется фильтром; «Gis bort»
   (цена 0/null) НЕ исключается.
3. **Этап 2 — дедупликация и трекинг цены.** Код есть в состоянии и цена не
   упала → пропуск. Цена упала на `PRICE_DROP_THRESHOLD` (дефолт 200) и более →
   `PRICE_DROP (было -> стало)`. Иначе `NEW`.
4. **Этап 3 — пре-фильтр по данным ленты** (`prefilter`): статусы, ценовой
   потолок, авто-баны по заголовку, whitelist по заголовку (если бренд не в
   заголовке — лот уходит в карточку с `whitelistPending`).
5. **Этап 4 — карточки + пост-фильтр** (`postfilter`): полный текст
   заголовок+описание → whitelist, авто-баны, критичные дефекты (нет подлокотников/
   подголовника), доставка/география, флаги. ВСЕ скачанные карточки регистрируются
   в состоянии (включая отсеянные), чтобы не приходили повторно. Лимит `CARDS_MAX`
   (дефолт 120) защищает тайм-бюджет прогона.
6. **Этап 5 — почта.** Если кандидатов 0 — письмо не отправляется. Иначе
   батч-письмо `[FINN-CHAIR-RADAR] Новые кресла (N шт.) — YYYY-MM-DD HH:MM`.
   Состояние сохраняется и после этапа 4, и в `finally` (всегда).

Ошибки на любом этапе логируются и не роняют прогон (за исключением фатальных
— они дают exit code 1, но состояние всё равно сохранено через `finally`).

## Фильтрация (src/prefilter.js)

### Whitelist (пропускаем ТОЛЬКО эти бренды/модели)

- **Топ-тир (`TIER: TOP_SCANDI`)**: Kinnarps (6000/8000/9000/Plus/Capella),
  RH (Logic 400/300/200, Mereo, Activ), HÅG/HAG (Sofi, Creed, H04, H05, Futu,
  Tribute, Capisco), Savo (S3, Soul, Spine, Invite, Ikon), Herman Miller
  (Aeron, Mirra, Embody, Sayl), Steelcase (Leap, Gesture, Think, Please),
  Malmstolen, Vitra (ID Trim, Headline), Martela (Logic, James), KAB Seating,
  Flokk, Giroflex, Interstuhl, Sedus, Haworth, Humanscale.
- **Бюджетный тир (`TIER: BUDGET_OK`) — ТОЛЬКО при цене ≤ 2500 kr**:
  IKEA Järvfjället, Sihoo (M57/C300/Doro), Svive Nord Prestige,
  IKEA Matchspel, IKEA Gruppspel.

Проверка — регекспами по заголовку (этап 3) и по заголовку+описанию (этап 4).
Если ни на одной ступени совпадения нет — `NO_WHITELIST_MATCH`, реджект.

### Жёсткий авто-бан (всегда реджект)

- Игровые/мусор: gamingstol, DXRacer, AKRacing, Secretlab, Arozzi,
  Noblechairs, l33t, Trust, Dacota, Cepter, Mission SG, Svive (кроме Nord
  Prestige), Renberget, Millberget, Flintan, Skruvsta, Hattefjäll, Langfjäll,
  **Markus** (банится по специальному требованию).
- Не тот тип мебели: spisestol, barstol, barnestol, krakk, besøksstol,
  konferansestol, møteromsstol, loungestol, lenestol, kontorpult, skrivebord.
- Убитые/некомплект/непродажа: defekt, ødelagt, siger, gassylinder,
  repobjekt, reservedeler, ønskes kjøpt, kjøpes, utleie.
- Критично: явное отсутствие подлокотников/подголовника (uten armlener,
  mangler armlener, ikke armlener, uten nakkestøtte, uten hodestøtte,
  mangler nakkestøtte) — реджект.

### Доставка и география (пользователь в 8800 Sandnessjøen, Nordland)

- **Пропуск**, если ХОТЯ БЫ одно: 1) Fiks ferdig / в описании `kan sendes` /
  `sender gjerne` / `posten` / `frakt`; 2) локация в Nordland/Helgeland
  (индекс 8000–8999 или Sandnessjøen, Alstahaug, Mosjøen, Mo i Rana, Bodø,
  Brønnøysund, Nordland, Helgeland).
- **Реджект**, если индекс вне 8000–8999 И нет доставки И в описании
  `må hentes` / `kun henting` / `sendes ikke` / `hentes i`, либо индекс вне
  диапазона и нет никаких признаков доставки (`FAR_AWAY_NO_SHIPPING`).
- Если локация не распарсилась и признаков доставки нет — лот пропускается
  с `SHIPPING_INFO: n/a` (консервативно, чтобы не потерять хорошие лоты
  с нестандартным форматом адреса).

### Флаги в письме

- `HEADREST: YES` (nakkestøtte/hodestøtte/headrest/nakkepute), иначе `CHECK_PHOTO`.
- `ARMRESTS: YES` (armlener/armlene/armrest), иначе `CHECK_PHOTO`.
- `BRAND_MATCH` — какой бренд/модель сработала.
- `TIER: TOP_SCANDI | BUDGET_OK`.
- `PRICE_DROP` — повторная отправка при снижении цены ≥ 200 kr:
  `STATUS: PRICE_DROP (old -> new)`.

## Дедупликация (критичный фикс)

Баг: в письме за 18:15 уже отправленные ранее лоты пришли повторно как `NEW`.

Исправления:

1. Новый файл состояния **`data/seen_chairs.json`** (старый `data/seen.json`
   оставлен в репо как исторический артефакт, не используется и не сбрасывается).
2. `src/state.js`: корректное чтение в начале прогона (битый JSON → бэкап +
   пустое состояние, без падения), атомарная запись (tmp + rename),
   валидация записей с ценой `null` (для «Gis bort»).
3. Workflow: auto-commit шаг коммитит `data/seen_chairs.json`
   (раньше коммитился `data/seen.json` — состояние кресел терялось между
   прогонами, отсюда повторные `NEW`).
4. Логика: `NEW` только если `finn_code` нет в состоянии. После этапа 4 все
   скачанные коды с ценой пишутся в состояние; повторное сохранение — в
   `finally` после попытки отправки письма.
5. Добавлен защитный лимит `CARDS_MAX=120` и дедупликация лотов из ленты и
   брендовых проходов по `finn_code`.

## Таблица env-конфигов

| Имя | Дефолт | Назначение |
|---|---|---|
| `GMAIL_USER` | — | Gmail-отправитель (обязателен для отправки) |
| `GMAIL_APP_PASSWORD` | — | App-пароль Gmail (обязателен для отправки) |
| `TARGET_EMAIL` | — | Кому отправлять отчёт (обязателен для отправки) |
| `ENABLE_EMAIL` | `false` (в workflow `'true'`) | Включить отправку письма |
| `FINN_CATEGORY_CODE` | `2.78.5196.215` | Код категории Finn (Kontorstoler) |
| `FINN_MAX_PRICE` | `5000` | Потолок цены в ленте, NOK |
| `PRICE_DROP_THRESHOLD` | `200` | Снижение цены для повторного письма, NOK |
| `LISTING_PAGES` | `3` | Сколько страниц свежей ленты обходить |
| `MAX_SEEN_AGE_DAYS` | `60` | Срок хранения записей состояния |
| `DRY_RUN` | `false` | Печатать письмо в консоль, не отправлять |
| `CARDS_MAX` | `120` | Максимум карточек, скачиваемых за прогон |
| `ENABLE_DISCORD` | `false` | **OFF по умолчанию.** Вернуть Discord (также нужны `DISCORD_WEBHOOK_URL`, `DISCORD_USER_ID`) — требует возврата кода в `index.js` |
| `ENABLE_AUDITOR` | `false` | **OFF по умолчанию.** Вернуть Gemini-аудит (также нужен `GEMINI_API_KEY`) — требует возврата кода в `index.js` |

## Workflow (`.github/workflows/finn-radar.yml`)

- Расписание: cron `9,39 * * * *` (каждые 30 минут), плюс ручной
  `workflow_dispatch`. `timeout-minutes: 15`, concurrency-группа с
  отменой незавершённого прогона.
- Этапы: checkout → setup-node 22 → `npm ci` → `node src/index.js`
  (env: только почтовые секреты + `ENABLE_EMAIL=true` + FINN-параметры;
  **Discord/Gemini секреты не передаются**) → auto-commit
  `data/seen_chairs.json` (всегда, `if: always()`).

## Как включить обратно Discord/Gemini (не рекомендуется)

Код модулей сохранён, но `src/index.js` их не импортирует. Для возврата нужно
вернуть этапы аудита/публикации в `index.js` (взять из git-истории), задать
`ENABLE_AUDITOR=true` / `ENABLE_DISCORD=true` и снова добавить секреты в env
workflow. Штатный режим работы — Gmail-only, без ИИ-аудита.
