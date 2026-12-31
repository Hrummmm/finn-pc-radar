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
- GPU обязателен. Явные 8 GB VRAM запрещены во всех тирах. Сохраняются баны слабых GTX/RTX, RTX 3060 8 GB, 4060/5060 без Ti, 4060 Ti/5060 Ti без подтверждённых 16 GB, RX 570/580/5700/6600 non-XT/7600.
- GTX 1080 Ti и RTX 2080 Ti разрешены как 11 GB-модели; RTX 2070 Super/2080 Super и другие 8 GB RTX 20xx остаются запрещены.
- Общие баны: HP Omen/Pavilion/Victus, MSI Infinite, Acer Predator/Nitro, Lenovo Legion/LOQ, Dell/Alienware; объявления о покупке/аренде, дефекты, запчасти, Apple, офисные/серверные ПК и `PARTS_ONLY`.

## Тир 1 — `AM5`

- Ryzen 7000/8000/9000; DDR5 32 или 64 GB в конфигурации 2×16 или 2×32.
- Явные 16 GB, 2×8, одна или четыре планки отсекаются. Неизвестная RAM → `RAM: CHECK`; неизвестный комплект при известной ёмкости тоже требует проверки.
- Основной итоговый потолок — **13 000 NOK**.
- Коридор **13 001–16 000 NOK** только для `TOP_TIER`: RTX 4070 Ti / 4070 Ti Super / 4080 / 5070 Ti / RX 7900 XT / 7900 XTX / 9070 XT или CPU 7800X3D / 9800X3D.

## Тир 2 — `BEST_IN_BUDGET`

- **CPU:** Ryzen 5600/5600X/5700X/5700X3D/5800X/5800X3D/5900X/5950X либо Intel Core i5/i7/i9 12-го поколения и новее, начиная с i5-12400. i7/i9 13/14 gen получают `FLAGS: INTEL_1314_CHECK`.
- **GPU:** RTX 3060 с подтверждёнными 12 GB, GTX 1080 Ti, RTX 2080 Ti, RX 6600 XT/6700/6700 XT и выше, Intel Arc B580; более сильные модели допускаются после общего VRAM-фильтра.
- **RAM:** минимум 16 GB, включая 2×8; DDR4 допускается. Неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 13 000 NOK**.

## Тир 3 — `VALUE`

- **CPU:** любые Ryzen 3000/5000 серий, включая 3600/3700X/3900X; Intel Core i5/i7/i9 10/11 gen, начиная с i5-10400. Модели Ryzen 5000 из списка тира 2 сохраняют более высокий `BEST_IN_BUDGET`.
- **GPU:** те же допустимые модели, что у `BEST_IN_BUDGET`, включая GTX 1080 Ti и RTX 2080 Ti. Общий запрет 8 GB VRAM не снят.
- **RAM:** минимум 16 GB; неизвестная RAM → `RAM: CHECK`.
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

Детерминированные тесты покрывают VALUE с Ryzen 3600 + GTX 1080 Ti + 16 GB ≤ 11k, запрет RTX 3060 8 GB, потолок 11k, BEST_IN_BUDGET с GTX 1080 Ti ≤ 13k, Intel 10 gen, запрет RTX 2080 Super, неизвестную RAM, условия дайджеста и порядок тиров в письме.
