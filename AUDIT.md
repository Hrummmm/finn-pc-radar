# AUDIT — FINN-PC-RADAR

Дата аудита: 2026-12-31. Репозиторий: `Hrummmm/finn-pc-radar`, ветка `main`.
В репозитории остаётся только PC-радар Finn.no. Кресельный workflow, модули и `seen_chairs.json` удалены; история Git сохраняет прежние версии. Единственный канал отчётов — Gmail; Gemini и Discord не используются.

## Архитектура

| Файл | Назначение |
|---|---|
| `src/pc-index.js` | Две страницы ленты → дедуп → пре-фильтр → карточки и спеки → находки или дневной дайджест |
| `src/pc-config.js` | PC-конфигурация, лимиты цен, `PC_AM5_ONLY`, настройки дайджеста |
| `src/pc-filter.js` | Детерминированное извлечение CPU/GPU/RAM/SSD, три тира и общие баны |
| `src/pc-mailer.js` | Приоритет DREAM_BUILD, сортировка S → A → B и по тирам, письмо, дайджест и Gmail |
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

## Игровой GPU-фильтр и GPU_CLASS

Фильтр оценивает пригодность для игр на максимальных настройках и тяжёлой многозадачности: виртуальных машин и параллельной работы. Основной игровой ориентир — CS2 на 3× 1440p 240 Гц. Для максимальных настроек и 1440p 8 GB видеопамяти недостаточно; RTX 3060 Ti, 3070/3070 Ti, 4060, 4060 Ti 8 GB, 5060 и прочие неподдерживаемые NVIDIA получают `GPU_8GB`, неподдерживаемые AMD — `GPU_BELOW_12GB`, Arc — `GPU_UNSUPPORTED`. RTX 3080 без явных 10/12 GB получает `GPU_VRAM_NOT_CONFIRMED_12GB`.

Каждый прошедший лот получает `GPU_CLASS: S|A|B`:

- **S:** RTX 3090/3090 Ti, 4080/Super, 4090, 5070 Ti, 5080, 5090; RX 7900 XT/XTX, 9070 XT.
- **A:** RTX 3080 Ti, 3080 non-Ti с явными 12 GB, 4070/Super/Ti/Ti Super, 5060 Ti 16 GB, 5070; RX 6900 XT/6950 XT/7800 XT/7900 GRE/9070.
- **B:** RTX 3080 non-Ti с явными 10 GB, 4060 Ti 16 GB; RX 6800/6800 XT.

Сортировка писем: сначала `DREAM_BUILD`, затем **S → A → B**, внутри каждого класса стабильно **AM5 → BEST_IN_BUDGET → VALUE**. Тема содержит `DREAM: M` и `TOP-GPU: M` при наличии соответствующих лотов. RTX 3090 non-Ti за итог ≤ 13 000 NOK дополнительно получает `PRICE_SUSPICIOUS`.

## CS2, многозадачность и DREAM_BUILD

- **CS2_BEAST: YES:** любой распознанный и допущенный Ryzen X3D, включая 5700X3D/5800X3D, 7800X3D/9800X3D и 7900X3D/7950X3D/9950X3D. Восьмиядерный 7800X3D остаётся игровым флагом, но не получает `MULTITASK_PRO`.
- **MULTITASK_PRO: YES:** CPU с 12+ ядрами — Ryzen 9 5900X/5950X, 7900X/7950X, 7900X3D/7950X3D, 9900X/9950X/9950X3D; Intel i7-13700/14700 и новее, i9-12900 и новее; Core Ultra 7 265K/KF и Core Ultra 9 285K/KF. Intel 13/14 gen сохраняет существующий `INTEL_1314_CHECK`. Остальные лоты явно получают `MULTITASK_PRO: NO`.
- **DREAM_BUILD: YES:** одновременно `CS2_BEAST` и `MULTITASK_PRO`, то есть 7900X3D/7950X3D/9950X3D из текущего allowlist. Это приоритет для CS2 и тяжёлой параллельной работы; такие лоты идут самыми первыми, до сортировки по GPU.
- Идеальная целевая сборка: **7800X3D/7950X3D + RTX 4070 Ti Super/4080/5070 Ti + 32–64 GB DDR5 + 1–2 TB NVMe**. Для максимальной многозадачности предпочтителен 7950X3D.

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

- Любой подтверждённый Ryzen 7000/8000/9000, включая 7600/7700/7800X3D/7900X3D/7950X3D и 9600X/9700X/9800X3D/9900X/9950X/9950X3D. Неизвестный CPU не получает AM5.
- RAM: обычно 32 или 64 GB DDR5; неизвестная RAM → `RAM: CHECK`; 16 GB только по `TOP_16GB`.
- Основной итоговый потолок — **13 000 NOK**.
- Коридор **13 001–16 000 NOK** проходят полные AM5-сборки с подтверждёнными 32/64 GB DDR5, известным SSD и NVIDIA с 12+ GB из игрового allowlist, включая 5060 Ti 16 GB и 4070 Super. RTX 3080 10 GB, AMD и неполные описания этот коридор не расширяют.
- GPU подчиняется общему игровому фильтру.

## Тир 2 — `BEST_IN_BUDGET`

- **CPU:** Ryzen 5700X/5700X3D/5800X/5800X3D/5900X/5950X; Intel i5-13600K/KF и новее, i7/i9 начиная с 12700/12900; Core Ultra 5 245K/KF и выше. i7/i9 13/14 gen сохраняют `INTEL_1314_CHECK`.
- Ryzen 3000, 5500/5600/5600G, Intel 10–11 gen, i5-12600K и другие старые 6-ядерники не проходят.
- **GPU/RAM:** общий игровой allowlist; минимум 32 GB RAM, DDR4 допускается; 16 GB только по `TOP_16GB`.
- **Цена:** итог **≤ 13 000 NOK**.

## Тир 3 — `VALUE`

- Только неизвестный CPU с `CPU: CHECK`; распознанные старые Ryzen и Intel не переводятся в VALUE, а отклоняются.
- **GPU/RAM:** общий игровой allowlist и минимум 32 GB; неизвестная RAM → `RAM: CHECK`.
- **Цена:** итог **≤ 11 000 NOK**, жёстко.
- `PC_AM5_ONLY=true` отключает оба не-AM5 тира.

## Письма и иерархия

Тема: `[FINN-PC-RADAR] Новые ПК (N шт.) — YYYY-MM-DD HH:MM`; при наличии соответствующих лотов добавляются `DREAM: M` и `TOP-GPU: M` (Europe/Oslo). Порядок: **DREAM_BUILD → S → A → B**, внутри каждого класса стабильно **AM5 → BEST_IN_BUDGET → VALUE**.

Каждый лот содержит `FINN_CODE`, `URL`, `STATUS`, `TIER`, `GPU_CLASS`, `MULTITASK_PRO`, `TITLE`, `PRICE_NOK`, `TOTAL_NOK`, `SPECS`, `FLAGS`, `SHIPPING_INFO`, `LOCATION`, `PUBLISHED`, `FULL_DESCRIPTION`. При совпадении условий после `MULTITASK_PRO` выводится `DREAM_BUILD: YES`. Для X3D в `FLAGS` добавляется `CS2_BEAST: YES`; для `TOP_16GB` добавляется `UPGRADE_RAM`. `PRICE_SUSPICIOUS` действует для RTX 3090 non-Ti при итоге ≤ 13 000 NOK. `PRICE_DROP old->new` требует снижения минимум на 500 kr.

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

Внешние детерминированные тесты покрывают `MULTITASK_PRO` для 5900X, отличие 7800X3D от 12+ ядерных CPU, 7900X3D/7950X3D/9950X3D и остальные Ryzen 9, Intel i7/i9 и Core Ultra 7/9, `DREAM_BUILD`, его первенство в сортировке, явные `YES/NO` в письме и тему `DREAM`/`TOP-GPU`.
