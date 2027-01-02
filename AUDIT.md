# AUDIT — FINN-PC-RADAR

Дата аудита: 2027-01-02. Репозиторий: `Hrummmm/finn-pc-radar`, ветка `main`.
В репозитории остаётся только PC-радар Finn.no. Кресельный workflow, модули и `seen_chairs.json` удалены; история Git сохраняет прежние версии. Единственный канал отчётов — Gmail; Gemini и Discord не используются.

## Архитектура

| Файл | Назначение |
|---|---|
| `src/pc-index.js` | Две страницы ленты → дедуп → пре-фильтр → карточки и спеки → основные и review-находки или дневной дайджест |
| `src/pc-config.js` | PC-конфигурация, лимиты цен, `PC_AM5_ONLY`, настройки дайджеста |
| `src/pc-filter.js` | Детерминированное извлечение CPU/GPU/RAM/SSD, три основных тира, общие баны и однокомпромиссный review |
| `src/pc-mailer.js` | Раздельная сортировка основных/review, приоритет DREAM_BUILD, письмо, дайджест и Gmail |
| `src/test-email.js` | Отдельная SMTP-проверка и тестовое письмо PC-радара |
| `src/scraper.js` | HTTP-клиент и DOM/JSON-LD-парсеры ленты и карточек |
| `src/state.js` | Дедуп, `PRICE_DROP`, prune, метаданные дайджеста/последней находки, tmp + rename |
| `src/pricing.js` | `TOTAL_NOK = цена + 600 kr`, кроме явного `Gratis frakt` |
| `data/seen_pc.json` | Общее состояние основных и review-лотов |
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
- Только для ограниченных `kan bruke`/`støtter` GPU может быть восстановлена из исходного текста с единственным review-кодом `GPU_CONTEXT_CHECK`. Прежняя, отсутствующая или отдельно продаваемая карта этим правилом не смягчается.
- Общие баны: HP Omen/Pavilion/Victus, MSI Infinite, Acer Predator/Nitro, Lenovo Legion/LOQ, Dell/Alienware, **Cepter и Greencom**; объявления о покупке/аренде/обмене, дефекты, запчасти, Apple, офисные/серверные ПК и `PARTS_ONLY`. `ProLiant`, `Supermicro` и `SuperServer` явно относятся к серверам; `minibordmaskin`/`bordmaskin` распознаются как готовый ПК, а не запчасти.
- Неоднозначный заголовок, похожий на комплектующие, проходит пре-фильтр только при одновременно распознанных CPU и GPU. После открытия карточки он получает `TITLE_CHECK`; обычные одиночные комплектующие остаются `PARTS_ONLY`.
- Каждый NEW/PRICE_DROP лот логируется как `PC DIAG` с `finn_code`, результатом пре-фильтра, заголовком и URL; секреты не выводятся.

## Основной игровой GPU-фильтр и GPU_CLASS

Основной allowlist не изменён. Фильтр оценивает пригодность для игр на максимальных настройках и тяжёлой многозадачности: виртуальных машин и параллельной работы. Основной игровой ориентир — CS2 на 3× 1440p 240 Гц. **`GPU_8GB` используется только при явно распознанных 8 GB VRAM**. Прочие неподдерживаемые NVIDIA получают `GPU_TOO_WEAK`, неподдерживаемые AMD без явных 8 GB — `GPU_VRAM_TOO_LOW`, Arc вне отдельного review-допуска — `GPU_UNSUPPORTED`. RTX 3080 без явных 10/12 GB допускается только на оценку с `GPU_VRAM_CHECK`.

Каждый основной лот получает `GPU_CLASS: S|A|B`:

- **S:** RTX 3090/3090 Ti, 4080/Super, 4090, 5070 Ti, 5080, 5090; RX 7900 XT/XTX, 9070 XT.
- **A:** RTX 3080 Ti, 3080 non-Ti с явными 12 GB, 4070/Super/Ti/Ti Super, 5060 Ti 16 GB, 5070; RX 6900 XT/6950 XT/7800 XT/7900 GRE/9070.
- **B:** RTX 3080 non-Ti с явными 10 GB, 4060 Ti 16 GB; RX 6800/6800 XT.

Основные лоты сортируются отдельно: сначала `DREAM_BUILD`, затем **S → A → B**, внутри каждого класса стабильно **AM5 → BEST_IN_BUDGET → VALUE**. Счётчики темы `DREAM: M` и `TOP-GPU: M` учитывают только основные лоты. RTX 3090 non-Ti за итог ≤ 13 000 NOK дополнительно получает `PRICE_SUSPICIOUS`.

## Режим «НА ОЦЕНКУ»

Review — отдельный результат пост-фильтра, а не ослабление основного allowlist. Допускается **ровно одно** мягкое отклонение. Два и более уникальных отклонения дают `REVIEW_MULTIPLE_COMPROMISES`; дополнительные условия силы проверяются после этого правила.

Допустимые единичные отклонения:

- `GPU_3060_TI_TIER`: RTX 3060 Ti, 3070, 3070 Ti или 2080 Ti без явных 8 GB.
- `GPU_AMD_REVIEW_TIER`: RX 6700 XT, 6750 XT или 7700 XT.
- `GPU_9060_XT_16GB`: RX 9060 XT только с явными 16 GB.
- `GPU_ARC_B580_12GB`: Arc B580 только с явными 12 GB.
- `GPU_VRAM_CHECK`: RTX 3080 без явных 10/12 GB.
- `CPU_OLDER_TIER`: Ryzen 3000/5600/5600X или Intel 10–11 gen; обязательны основной GPU класса A/S и итог ≤13 000 NOK, иначе `CPU_REVIEW_REQUIRES_GPU_A_OR_S` или обычный ценовой отказ.
- `AM5_AMD_HIGH_BUDGET`: полная AM5-сборка с GPU AMD класса A/S, DDR5 32/64 GB и известным SSD при итоге 13 001–16 000 NOK.
- `RAM_NONSTANDARD`: нестандартная RAM 32+ GB, включая 48/96/128 GB, один модуль или четыре модуля; для AM5 сохраняется требование DDR5.
- `CHEAP_PLATFORM`: A520/A520M/H610/H610M при итоге >8 000 NOK.
- `WEAK_PSU`: Inter-Tech Argus, Kolink Core, Aerocool KCAS, FSP HEXA или Chieftec Smart.
- `TITLE_CHECK`: ограниченный неоднозначный заголовок с распознанными CPU и GPU, проверенный после открытия карточки.
- `GPU_CONTEXT_CHECK`: ограниченный контекст `kan bruke`/`støtter` без других негативных GPU-контекстов.

Для `CHEAP_PLATFORM` и `WEAK_PSU` обязательна сильная остальная конфигурация: подтверждённый основной AM5/BEST_IN_BUDGET CPU, GPU A/S, известные RAM 32+ GB и SSD. Иначе возвращается `REVIEW_REQUIRES_STRONG_BASE`.

Жёсткие запреты не переводятся в review: OEM/office/server/Apple/parts/defects/exchange/rent, явное отсутствие обязательных комплектующих, RAM <32 GB кроме существующего `TOP_16GB`, GPU ниже допустимого уровня, любые явные 8 GB VRAM и итог >16 000 NOK. Из-за строгого запрета 8 GB RTX 3060 Ti без указания объёма может попасть на оценку, а RTX 3060 Ti с явными 8 GB отклоняется с `GPU_8GB`.

## CS2, многозадачность и DREAM_BUILD

- **CS2_BEAST: YES:** любой распознанный и допущенный Ryzen X3D, включая 5700X3D/5800X3D, 7800X3D/9800X3D и 7900X3D/7950X3D/9950X3D. Восьмиядерный 7800X3D остаётся игровым флагом, но не получает `MULTITASK_PRO`.
- **MULTITASK_PRO: YES:** CPU с 12+ ядрами — Ryzen 9 5900X/5950X, 7900X/7950X, 7900X3D/7950X3D, 9900X/9950X/9950X3D; Intel i7-13700/14700 и новее, i9-12900 и новее; Core Ultra 7 265K/KF и Core Ultra 9 285K/KF. Intel 13/14 gen сохраняет существующий `INTEL_1314_CHECK`. Остальные лоты явно получают `MULTITASK_PRO: NO`.
- **DREAM_BUILD: YES:** одновременно `CS2_BEAST` и `MULTITASK_PRO`, то есть 7900X3D/7950X3D/9950X3D из текущего allowlist. Это приоритет только внутри основных находок.
- Идеальная целевая сборка: **7800X3D/7950X3D + RTX 4070 Ti Super/4080/5070 Ti + 32–64 GB DDR5 + 1–2 TB NVMe**. Для максимальной многозадачности предпочтителен 7950X3D.

## Неполные описания и явное отсутствие комплектующих

Неполное описание само по себе не является причиной отказа. Если CPU, RAM или SSD не удалось распознать, лот допускается с флагами `CPU: CHECK`, `RAM: CHECK`, `SSD: CHECK` и значением `[?]`. GPU обязан быть распознан в допустимом контексте и пройти основной VRAM-allowlist либо одно из review-исключений.

`SPECS_INCOMPLETE` удалён. Явные `uten/mangler/without/no/без` непосредственно перед RAM/SSD/CPU/GPU (с необязательным объёмом) дают `MISSING_COMPONENT`; `uten GPU/skjermkort` включено в это правило. Правило не перескакивает через переносы строк, знаки препинания или произвольные фразы: реальное `uten noken problem\n\nCPU` не означает отсутствие CPU. `kan utvides med mer RAM` не означает отсутствие. Неизвестный CPU получает консервативный `VALUE` с потолком 11 000 NOK. Распознанный слабый CPU либо отклоняется, либо при соблюдении всех условий получает единственный `CPU_OLDER_TIER`.

## Минимум 32 GB RAM и исключение `TOP_16GB`

Неизвестная RAM пропускается с `RAM: CHECK`; для AM5 сохраняются 32–64 GB DDR5 в основном потоке. Известный объём меньше 32 GB отклоняется с `RAM_BELOW_32`; нестандартные конфигурации 32+ GB могут получить только `RAM_NONSTANDARD`.

Исключение 16 GB требует CPU из обновлённого allowlist, топовый GPU, подтверждённый SSD и отсутствие других компромиссов. Неизвестные CPU/SSD не допускаются.

- **CPU:** любой подтверждённый AM5; Ryzen 5700X/5700X3D/5800X/5800X3D/5900X/5950X; Intel i5-13600K/KF и новее, i7-12700+, i9-12900+, Core Ultra 5 245K/KF и выше.
- **GPU:** RTX 3080 только 12 GB, 3080 Ti, 3090/3090 Ti, RTX 4070 и выше, 5060 Ti 16 GB; RX 7800 XT/7900 GRE/XT/XTX и RX 9070/9070 XT.
- В письмо добавляется `UPGRADE_RAM: YES — 16 GB, докупить до 32+ ГБ (топ-начинка, единственный компромисс)`.

## Тир 1 — `AM5`

- Любой подтверждённый Ryzen 7000/8000/9000, включая 7600/7700/7800X3D/7900X3D/7950X3D и 9600X/9700X/9800X3D/9900X/9950X/9950X3D. Неизвестный CPU не получает AM5.
- RAM: обычно 32 или 64 GB DDR5; неизвестная RAM → `RAM: CHECK`; 16 GB только по `TOP_16GB`; нестандартные 32+ GB — только review.
- Основной итоговый потолок — **13 000 NOK**.
- Коридор **13 001–16 000 NOK** в основном потоке проходят полные AM5-сборки с подтверждёнными 32/64 GB DDR5, известным SSD и NVIDIA с 12+ GB из игрового allowlist, включая 5060 Ti 16 GB и 4070 Super. RTX 3080 10 GB, AMD и неполные описания этот основной коридор не расширяют.
- Полная AM5+AMD A/S-сборка в этом коридоре может получить единственный `AM5_AMD_HIGH_BUDGET`.

## Тир 2 — `BEST_IN_BUDGET`

- **Основной CPU:** Ryzen 5700X/5700X3D/5800X/5800X3D/5900X/5950X; Intel i5-13600K/KF и новее, i7/i9 начиная с 12700/12900; Core Ultra 5 245K/KF и выше. i7/i9 13/14 gen сохраняют `INTEL_1314_CHECK`.
- Ryzen 3000, 5600/5600X и Intel 10–11 gen не входят в основной allowlist. Они могут получить только `CPU_OLDER_TIER` с основным GPU A/S и при соблюдении ценового лимита; 5500/5600G и другие неперечисленные старые CPU не проходят.
- **GPU/RAM:** основной игровой allowlist либо одно review-исключение; минимум 32 GB RAM, DDR4 допускается; 16 GB только по `TOP_16GB`.
- **Цена:** итог **≤ 13 000 NOK**, включая review.

## Тир 3 — `VALUE`

- Только неизвестный CPU с `CPU: CHECK`; распознанные старые Ryzen и Intel не переводятся в VALUE.
- **GPU/RAM:** основной игровой allowlist либо одно допустимое review-исключение; минимум 32 GB, неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 11 000 NOK**, жёстко.
- `PC_AM5_ONLY=true` отключает оба не-AM5 тира, включая review со старым CPU.

## Письма и иерархия

Тема: `[FINN-PC-RADAR] Новые ПК (N шт.) — YYYY-MM-DD HH:MM`; при наличии основных лотов добавляются `DREAM: M` и `TOP-GPU: M`, при наличии review — `НА ОЦЕНКУ: M` (Europe/Oslo). Review-only письмо также содержит `НА ОЦЕНКУ: M` и строку `ОСНОВНЫХ НАХОДОК: 0`.

Основные и review-лоты находятся в разных секциях `ОСНОВНЫЕ НАХОДКИ` и `НА ОЦЕНКУ` и сортируются независимо. Порядок внутри каждой секции: **DREAM_BUILD → S → A → B**, затем **AM5 → BEST_IN_BUDGET → VALUE**. Review без основного GPU-класса получает `GPU_CLASS: REVIEW`.

Каждый лот содержит `FINN_CODE`, `URL`, `STATUS`, `TIER`, `GPU_CLASS`, `MULTITASK_PRO`, `TITLE`, `PRICE_NOK`, `TOTAL_NOK`, `SPECS`, `FLAGS`, `SHIPPING_INFO`, `LOCATION`, `PUBLISHED`, `FULL_DESCRIPTION`. При совпадении условий после `MULTITASK_PRO` выводится `DREAM_BUILD: YES`. Для X3D в `FLAGS` добавляется `CS2_BEAST: YES`; для `TOP_16GB` добавляется `UPGRADE_RAM`. `PRICE_SUSPICIOUS` действует для RTX 3090 non-Ti при итоге ≤ 13 000 NOK. `PRICE_DROP old->new` требует снижения минимум на 500 kr.

Каждый review-лот дополнительно содержит `IDEAL: NO`, `REVIEW_REASONS` с машинными кодами и понятное русское `WARNING`. Эти лоты не выдаются за идеальные и не участвуют в счётчиках основных DREAM/TOP-GPU.

### Дневной дайджест «радар жив»

- Если кандидатов нет, дата Europe/Oslo отличается от `state.lastDigestDate` и час Oslo ≥ `DIGEST_HOUR`, отправляется `[FINN-PC-RADAR] Дневной дайджест — YYYY-MM-DD`.
- Дайджест содержит число уникальных лотов за прогон, `NEW`, `PRICE_DROP`, топ-5 причин пре-/пост-фильтра с количеством, размер состояния и `lastFindAt`, если оно записано.
- После успешной отправки дайджеста записывается `lastDigestDate`. При успешной обычной отправке также записываются `lastDigestDate` и `lastFindAt`.
- `DAILY_DIGEST=true` по умолчанию; `DIGEST_HOUR=20` по умолчанию.
- Dry-run ничего не отправляет и не записывает; `lastDigestDate` и `lastFindAt` не изменяются.

## Дедупликация и состояние

1. Записи старше 60 дней удаляются в памяти; лоты дедуплицируются по `finn_code`.
2. Неизвестный код → `NEW`; известный без достаточного снижения → `SKIP_SAME_PRICE`; снижение ≥ 500 kr → `PRICE_DROP`.
3. Все успешно скачанные карточки регистрируются общим `register()` до пост-фильтра, включая основные, review и отсеянные лоты. Отдельного review-состояния нет.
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
for file in src/*.js; do node --check "$file" || exit 1; done
node ../filter-tests.js
git diff --check
```

Внешний детерминированный `filter-tests.js` не входит в runtime. Регрессии покрывают реальное `uten noken problem\n\nCPU`, настоящие `uten/mangler/without/no` перед GPU/RAM/SSD, `minibordmaskin`/`bordmaskin`, ProLiant/Supermicro/SuperServer и сохранение `PARTS_ONLY` для RAM. GPU-тесты различают `GPU_TOO_WEAK`, `GPU_VRAM_TOO_LOW` и явные `GPU_8GB`, включая GTX 1660 Super 6 GB и RTX 3060 Ti 8 GB. Контрольные примеры подтверждают неизменный основной PASS, RTX 3060 Ti без явных 8 GB → review, RX 6700 XT → review и отказ двух компромиссов.
