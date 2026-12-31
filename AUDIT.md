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
- GPU обязателен; неуказанный после очистки контекста GPU получает `GPU_MISSING`.
- Для извлечения GPU исключаются предложения с `brukt med`, `brukt … kombinasjon med`, `tidligere`, `uten`, `mangler`, `følger ikke med`, `ikke inkludert`, `solgt separat`, `oppgradert fra`, `kan bruke`, `støtter`. Это не даёт принять прежнюю или отсутствующую карту за установленную. Явные `uten GPU/skjermkort` дополнительно дают `MISSING_COMPONENT`.
- Общие баны: HP Omen/Pavilion/Victus, MSI Infinite, Acer Predator/Nitro, Lenovo Legion/LOQ, Dell/Alienware, **Cepter и Greencom**; объявления о покупке/аренде, дефекты, запчасти, Apple, офисные/серверные ПК и `PARTS_ONLY`.
- A520/A520M/H610/H610M при итоге дороже **8 000 NOK** → `CHEAP_PLATFORM`. Inter-Tech Argus, Kolink Core, Aerocool KCAS, FSP HEXA и Chieftec Smart → `WEAK_PSU`.

## Жёсткий GPU/VRAM-фильтр

Все 8 GB и остальные варианты с VRAM меньше 12 GB отклоняются. Прежняя планка RTX 3060 Ti и допуск Arc полностью удалены.

- **NVIDIA:** RTX 3080 только с явными 12 GB; 3080 Ti; 3090/3090 Ti; 4060 Ti только с явными 16 GB; 4070/4070 Super/4070 Ti/4070 Ti Super; 4080/4080 Super; 4090; 5060 Ti только с явными 16 GB; 5070/5070 Ti.
- RTX 3060 Ti, 3070/3070 Ti, 4060, 4060 Ti 8 GB, 5060 и прочие 8 GB получают `GPU_8GB`. RTX 3080 10 GB также отклоняется; без подтверждения 12 GB — `GPU_VRAM_NOT_CONFIRMED_12GB`.
- **AMD:** RX 6800/6800 XT/6900 XT/6950 XT/7800 XT/7900 GRE/7900 XT/7900 XTX/9070/9070 XT. Все эти лоты получают `CUDA: NO`, `AI: NO`: для игр подходят, но для локальных CUDA-нейронок не считаются приоритетными.

## AI_READY и AI_OK для локальных нейронок

В письме используется единая строка `AI: READY|OK|NO`:

- **READY — NVIDIA 16+ GB:** 4060 Ti 16 GB, 5060 Ti 16 GB, 4070 Ti Super, 4080/Super, 4090, 5070 Ti, 3090/3090 Ti.
- **OK — NVIDIA 12 GB:** 3080 12 GB, 3080 Ti, 4070, 4070 Super, 4070 Ti, 5070.
- **NO:** AMD и остальные варианты. Более слабые NVIDIA не проходят GPU-фильтр вообще.

Сортировка писем: **READY → OK → остальные**, внутри каждой группы стабильно **AM5 → BEST_IN_BUDGET → VALUE**. Тема по-прежнему содержит `AI_READY: M` при `M > 0`. RTX 3090 non-Ti за итог ≤ 13 000 NOK дополнительно получает `PRICE_SUSPICIOUS`.

## Неполные описания и явное отсутствие комплектующих

Неполное описание само по себе не является причиной отказа. Если CPU, RAM или SSD не удалось распознать, лот допускается с флагами `CPU: CHECK`, `RAM: CHECK`, `SSD: CHECK` и значением `[?]`. GPU обязан быть распознан в допустимом контексте и пройти VRAM-allowlist.

`SPECS_INCOMPLETE` удалён. Явные `uten/mangler/without/no/без` перед RAM/SSD/CPU/GPU и другими обязательными комплектующими дают `MISSING_COMPONENT`; `uten GPU/skjermkort` включено в это правило. `kan utvides med mer RAM` не означает отсутствие. Неизвестный CPU получает консервативный `VALUE` с потолком 11 000 NOK, но распознанный слабый CPU отклоняется.

## Минимум 32 GB RAM и исключение `TOP_16GB`

Неизвестная RAM пропускается с `RAM: CHECK`; для AM5 сохраняются 32–64 GB DDR5 и прежние проверки конфигурации. Известный объём меньше 32 GB отклоняется с `RAM_BELOW_32`.

Исключение 16 GB требует CPU из обновлённого allowlist, топовый GPU, подтверждённый SSD и отсутствие других компромиссов. Неизвестные CPU/SSD не допускаются.

- **CPU:** любой подтверждённый AM5; Ryzen 5700X/5700X3D/5800X/5800X3D/5900X/5950X; Intel i5-13600K/KF и новее, i7-12700+, i9-12900+, Core Ultra 5 245K/KF и выше.
- **GPU:** RTX 3080 только 12 GB, 3080 Ti, 3090/3090 Ti, RTX 4070 и выше, 5060 Ti 16 GB; RX 7800 XT/7900 GRE/XT/XTX и RX 9070/9070 XT.
- В письмо добавляется `UPGRADE_RAM: YES — 16 GB, докупить до 32+ ГБ (топ-начинка, единственный компромисс)`.

## Тир 1 — `AM5`

- Любой подтверждённый Ryzen 7000/8000/9000, включая 7600/7700/7800X3D/9600X/9700X/9800X3D. Неизвестный CPU не получает AM5.
- RAM: обычно 32 или 64 GB DDR5; неизвестная RAM → `RAM: CHECK`; 16 GB только по `TOP_16GB`.
- Основной итоговый потолок — **13 000 NOK**.
- Коридор **13 001–16 000 NOK** проходят полные AM5-сборки с подтверждёнными 32/64 GB DDR5, известным SSD и любой NVIDIA из нового 12–16+ GB allowlist, включая 5060 Ti 16 GB и 4070 Super. AMD и неполные описания этот коридор не расширяют.
- GPU подчиняется общему VRAM-фильтру.

## Тир 2 — `BEST_IN_BUDGET`

- **CPU:** Ryzen 5700X/5700X3D/5800X/5800X3D/5900X/5950X; Intel i5-13600K/KF и новее, i7/i9 начиная с 12700/12900; Core Ultra 5 245K/KF и выше. i7/i9 13/14 gen сохраняют `INTEL_1314_CHECK`.
- Ryzen 3000, 5500/5600/5600G, Intel 10–11 gen, i5-12600K и другие старые 6-ядерники не проходят.
- **GPU/RAM:** общий VRAM-allowlist; минимум 32 GB RAM, DDR4 допускается; 16 GB только по `TOP_16GB`.
- **Цена:** итог **≤ 13 000 NOK**.

## Тир 3 — `VALUE`

- Только неизвестный CPU с `CPU: CHECK`; распознанные старые Ryzen и Intel не переводятся в VALUE, а отклоняются.
- **GPU/RAM:** общий VRAM-allowlist и минимум 32 GB; неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 11 000 NOK**, жёстко.
- `PC_AM5_ONLY=true` отключает оба не-AM5 тира.

## Письма и иерархия

Тема: `[FINN-PC-RADAR] Новые ПК (N шт.) — YYYY-MM-DD HH:MM`; при `M > 0` добавляется `AI_READY: M` (Europe/Oslo). Порядок: **READY → OK → остальные**, внутри каждой группы стабильно **AM5 → BEST_IN_BUDGET → VALUE**.

Каждый лот содержит `FINN_CODE`, `URL`, `STATUS`, `TIER`, `AI`, `TITLE`, `PRICE_NOK`, `TOTAL_NOK`, `SPECS`, `FLAGS`, `SHIPPING_INFO`, `LOCATION`, `PUBLISHED`, `FULL_DESCRIPTION`. AMD получает `CUDA: NO`; для `TOP_16GB` после `AI` добавляется `UPGRADE_RAM`. `PRICE_SUSPICIOUS` действует для RTX 3090 non-Ti при итоге ≤ 13 000 NOK. `PRICE_DROP old->new` требует снижения минимум на 500 kr.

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

Детерминированные тесты включают реальные сценарии FINN 483596724 (`MISSING_COMPONENT`, история с RTX 4080 не считается установленной картой) и 483605760 (Cepter E-Sport R46 отклоняется). Также покрыты 8/10 GB VRAM, RTX 3080 12 GB, AI READY/OK/NO, `CUDA: NO`, старые CPU, `CHEAP_PLATFORM`, `WEAK_PSU`, расширенный AM5-коридор, неизвестная RAM и `UPGRADE_RAM` для 5900X + RTX 3080 12 GB + 16 GB RAM.
