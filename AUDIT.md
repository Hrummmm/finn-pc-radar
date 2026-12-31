# AUDIT — FINN-PC-RADAR

Дата аудита: 2026-12-31. Репозиторий: `Hrummmm/finn-pc-radar`, ветка `main`.
В репозитории остаётся только PC-радар Finn.no. Кресельный workflow, модули и `seen_chairs.json` удалены; история Git сохраняет прежние версии. Единственный канал отчётов — Gmail; Gemini и Discord не используются.

## Архитектура

| Файл | Назначение |
|---|---|
| `src/pc-index.js` | Две страницы ленты → дедуп → пре-фильтр → карточки и спеки → находки или дневной дайджест |
| `src/pc-config.js` | PC-конфигурация, лимиты цен, `PC_AM5_ONLY`, настройки дайджеста |
| `src/pc-filter.js` | Детерминированное извлечение CPU/GPU/RAM/SSD, три тира и общие баны |
| `src/pc-mailer.js` | Сортировка находок по тирам, обычное письмо, дайджест и Gmail-отправка |
| `src/test-email.js` | Отдельная SMTP-проверка и тестовое письмо PC-радара |
| `src/scraper.js` | HTTP-клиент и DOM/JSON-LD-парсеры ленты и карточек |
| `src/state.js` | Дедуп, `PRICE_DROP`, prune, метаданные дайджеста/последней находки, tmp + rename |
| `src/pricing.js` | `TOTAL_NOK = цена + 600 kr`, кроме явного `Gratis frakt` |
| `data/seen_pc.json` | Состояние только ПК |
| `data/seen.json` | Исторический PC-файл старой версии; не читается и не перезаписывается |

Зависимости: `cheerio`, `dotenv`, `nodemailer`. Node.js 22+.

## Сеть и устойчивость

- Таймаут HTTP-запроса — 20 секунд, максимум 3 попытки.
- Сетевые ошибки, таймауты, HTTP 429 и 5xx повторяются с backoff и jitter; 403 и другие неповторяемые 4xx не ретраятся.
- Между карточками пауза 1,5–3 секунды; между страницами ленты также есть пауза.
- Ошибка страницы или карточки логируется и не останавливает остальной прогон. Ошибочная карточка не регистрируется как обработанная.
- `PC_CARDS_MAX=80` ограничивает длительность прогона.

## Лента и общие правила

- Категория `product_category=2.93.3215.44`, `sort=PUBLISHED_DESC`, `price_to=16000`, две страницы.
- Цена обязательна. `TOTAL_NOK` включает 600 kr доставки, если нет явного `Gratis frakt`.
- GPU обязателен; неуказанный GPU получает `GPU_MISSING`. Единая минимальная планка для **AM5, BEST_IN_BUDGET и VALUE** — производительность **не ниже RTX 3060 Ti**.
- **NVIDIA:** RTX 3060 Ti; 3070/3070 Ti; 3080/3080 Ti/3090/3090 Ti; вся 40-серия начиная с 4060; вся 50-серия начиная с 5060; RTX 2080 Ti.
- **AMD:** RX 6700 XT/6750 XT; 6800/6800 XT/6900 XT/6950 XT; 7700 XT/7800 XT/7900 XT/7900 XTX; 9060 XT/9070/9070 XT.
- **Intel:** Arc B570/B580.
- Запрещены более слабые модели, включая RTX 3050/3060 (включая 12 GB), RTX 2060/2070/2080 non-Ti, GTX 1080 Ti/16xx, RX 6600/6600 XT/6700/7600 и всё старше или слабее. Причина — `GPU_BELOW_3060_TI`.
- **8 GB VRAM само по себе больше не бан:** производительность определяется моделью, а не объёмом памяти. Поэтому RTX 3060 Ti 8 GB, RTX 4060 8 GB и 4060 Ti 8/16 GB допускаются, а более слабая RTX 3060 12 GB отсекается.
- Общие баны: HP Omen/Pavilion/Victus, MSI Infinite, Acer Predator/Nitro, Lenovo Legion/LOQ, Dell/Alienware; объявления о покупке/аренде, дефекты, запчасти, Apple, офисные/серверные ПК и `PARTS_ONLY`.

## Неполные описания и явное отсутствие комплектующих

Неполное описание само по себе не является причиной отказа. Если CPU, RAM или SSD не удалось распознать, лот допускается с флагами `CPU: CHECK`, `RAM: CHECK`, `SSD: CHECK` и значением `[?]` в соответствующем поле. GPU остаётся исключением: он обязан быть распознан и пройти allowlist, иначе `GPU_MISSING` / `GPU_BELOW_3060_TI`.

Причина `SPECS_INCOMPLETE` полностью удалена. Жёсткий реджект `MISSING_COMPONENT` применяется только при **явном заявлении об отсутствии** комплектующего:

- норвежские формулировки `uten RAM/minne/SSD/harddisk/lagring`, `mangler RAM/SSD`, `selges uten minne/SSD`;
- английские `without/no RAM/memory/SSD/storage/hard disk/CPU/processor`, включая `no RAM/SSD installed`;
- русские `без ОЗУ/оперативной памяти/SSD/накопителя/процессора`.

Фраза `kan utvides med mer RAM` не означает отсутствие и не отклоняется. Неизвестный CPU не получает AM5-статус: применяется консервативный тир `VALUE` и его потолок 11 000 NOK. При `PC_AM5_ONLY=true` такой лот отклоняется.

## Тир 1 — `AM5`

- Подтверждённый Ryzen 7000/8000/9000. Неизвестный CPU никогда не получает тир AM5.
- Если RAM указана, требуется 32 или 64 GB DDR5; известные неподходящие конфигурации по-прежнему отсекаются. Явный комплект 2×16/2×32 больше не обязателен. Неизвестная RAM → `RAM: CHECK`.
- Основной итоговый потолок — **13 000 NOK**.
- Коридор **13 001–16 000 NOK** только для `TOP_TIER`: RTX 4070 Ti / 4070 Ti Super / 4080 / 5070 Ti / RX 7900 XT / 7900 XTX / 9070 XT или CPU 7800X3D / 9800X3D.
- GPU подчиняется общему allowlist не ниже RTX 3060 Ti.

## Тир 2 — `BEST_IN_BUDGET`

- **CPU:** Ryzen 5600/5600X/5700X/5700X3D/5800X/5800X3D/5900X/5950X либо Intel Core i5/i7/i9 12-го поколения и новее, начиная с i5-12400. i7/i9 13/14 gen получают `FLAGS: INTEL_1314_CHECK`.
- **GPU:** общий allowlist не ниже RTX 3060 Ti, включая RTX 2080 Ti и Intel Arc B570/B580; GTX 1080 Ti больше не допускается.
- **RAM:** если указана — минимум 16 GB, включая 2×8; DDR4 допускается. Неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 13 000 NOK**.

## Тир 3 — `VALUE`

- **CPU:** любые Ryzen 3000/5000 серий, включая 3600/3700X/3900X; Intel Core i5/i7/i9 10/11 gen, начиная с i5-10400. Модели Ryzen 5000 из списка тира 2 сохраняют более высокий `BEST_IN_BUDGET`. Неизвестный CPU → `CPU: CHECK` и консервативно этот тир.
- **GPU:** тот же общий allowlist не ниже RTX 3060 Ti, без отдельного VRAM-бана.
- **RAM:** если указана — минимум 16 GB; неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 11 000 NOK**, жёстко.
- `PC_AM5_ONLY=true` отключает оба не-AM5 тира.

## Письма и иерархия

Обычная тема: `[FINN-PC-RADAR] Новые ПК (N шт.) — YYYY-MM-DD HH:MM` (Europe/Oslo). Находки сортируются: **AM5 → BEST_IN_BUDGET → VALUE**.

Каждый лот содержит `FINN_CODE`, `URL`, `STATUS`, `TIER`, `TITLE`, `PRICE_NOK`, `TOTAL_NOK`, `SPECS`, `FLAGS`, `SHIPPING_INFO`, `LOCATION`, `PUBLISHED`, `FULL_DESCRIPTION`. `PRICE_DROP old->new` требует снижения минимум на 500 kr. Лог содержит счётчики всех трёх тиров.

### Дневной дайджест «радар жив»

- Если кандидатов нет, дата Europe/Oslo отличается от `state.lastDigestDate` и час Oslo ≥ `DIGEST_HOUR`, отправляется `[FINN-PC-RADAR] Дневной дайджест — YYYY-MM-DD`.
- Дайджест содержит число уникальных лотов за прогон, `NEW`, `PRICE_DROP`, топ-5 причин пре-/пост-фильтра с количеством, размер состояния и `lastFindAt`, если оно записано.
- После успешной отправки дайджеста записывается `lastDigestDate`. При успешной обычной отправке также записываются `lastDigestDate` и `lastFindAt`.
- `DAILY_DIGEST=true` по умолчанию; `DIGEST_HOUR=20` по умолчанию.
- Dry-run ничего не отправляет и не записывает; `lastDigestDate` и `lastFindAt` не изменяются.

## Дедупликация и состояние

1. Записи старше 60 дней удаляются в памяти; лоты дедуплицируются по `finn_code`.
2. Неизвестный код → `NEW`; известный без достаточного снижения → `SKIP_SAME_PRICE`; снижение ≥ 500 kr → `PRICE_DROP`.
3. Все успешно скачанные карточки регистрируются, включая отсеянные пост-фильтром.
4. Запись атомарная: временный файл с PID + `rename`; временный файл очищается при ошибке.
5. Битый JSON в обычном режиме сохраняется в `.corrupt-<timestamp>` перед пересозданием. В dry-run ничего не переименовывается.
6. Workflow коммитит только `data/seen_pc.json`; существующее состояние не сбрасывается.

## Env

| Имя | Дефолт | Назначение |
|---|---|---|
| `GMAIL_USER` | — | Gmail-отправитель, секрет |
| `GMAIL_APP_PASSWORD` | — | App Password, секрет |
| `TARGET_EMAIL` | `taran.v.kross@gmail.com` в Actions Secrets | Получатель, секрет |
| `ENABLE_EMAIL` | `false`; в Actions `true` | Разрешение отправки |
| `DRY_RUN` | `false` | Без письма и записи состояния |
| `DAILY_DIGEST` | `true` | Вечерний дайджест при нуле кандидатов |
| `DIGEST_HOUR` | `20` | Минимальный час Europe/Oslo, 0–23 |
| `PC_FINN_CATEGORY_CODE` | `2.93.3215.44` | Категория ПК |
| `PC_FINN_MAX_PRICE` | `16000` | Цена ленты |
| `PC_TARGET_MAX_TOTAL` | `13000` | Потолок AM5/BEST_IN_BUDGET |
| `PC_VALUE_MAX_TOTAL` | `11000` | Жёсткий потолок VALUE |
| `PC_PRICE_HARD_MAX_TOTAL` | `16000` | Абсолютный итоговый предел |
| `PC_PRICE_DROP_THRESHOLD` | `500` | Порог снижения цены |
| `PC_MAX_SEEN_AGE_DAYS` | `60` | Срок хранения записей |
| `PC_CARDS_MAX` | `80` | Лимит карточек |
| `PC_AM5_ONLY` | `false` | `true` отключает BEST_IN_BUDGET и VALUE |

Нужны только три Actions Secrets: `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `TARGET_EMAIL`. Их значения не читались и не изменялись.

## GitHub Actions

Единственный workflow: `.github/workflows/finn-pc-radar.yml`, cron `19,49 * * * *`, Node 22, `npm ci`, `contents: write`, `timeout-minutes: 15`.

`workflow_dispatch` поддерживает boolean `dry_run=false` и `test_email=false`. При `test_email=true` выполняется только `node src/test-email.js`; основной PC-шаг и auto-commit пропускаются. Concurrency-группа `finn-pc-radar-main` не отменяет уже идущий прогон. Auto-commit использует `pull --rebase` и пропускается при dry-run.

## Проверки

```bash
npm ci
node --check src/pc-index.js
DRY_RUN=true node src/pc-index.js
```

Детерминированные тесты покрывают неизвестные CPU/RAM/SSD с соответствующими `CHECK`, `selges uten RAM` и `uten SSD` → `MISSING_COMPONENT`, норвежские/английские/русские варианты явного отсутствия, проход `kan utvides med mer RAM`, смягчённый AM5 RAM-режим, `GPU_MISSING`, GPU-планку и полный BEST_IN_BUDGET ≤ 13k.
