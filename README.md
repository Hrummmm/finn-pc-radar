# FINN-PC-RADAR

Node.js-радар игровых ПК на Finn.no с отчётами на Gmail. Кресельный радар полностью удалён.

Три тира:

- **AM5** — DDR5 32/64 GB, итог до 13 000 NOK; до 16 000 NOK только TOP_TIER.
- **BEST_IN_BUDGET** — сильные AM4/Intel 12+, минимум 32 GB RAM, итог до 13 000 NOK.
- **VALUE** — Ryzen 3000/5000 или Intel 10/11 gen, минимум 32 GB RAM, итог до 11 000 NOK.

Во всех тирах неизвестная RAM проходит с `RAM: CHECK`. Единственное исключение из минимума 32 GB — 16 GB при подтверждённых топовых CPU и GPU, известном SSD и без других компромиссов: лот получает `UPGRADE_RAM` с рекомендацией докупить память. 8 GB всегда отклоняется с `RAM_BELOW_32`.

Во всех тирах действует единая планка GPU **не ниже RTX 3060 Ti**. RTX 2080 Ti и Arc B570/B580 допускаются; RTX 3060 и GTX 1080 Ti отсекаются. 8 GB VRAM само по себе больше не бан: RTX 3060 Ti 8 GB и RTX 4060 8 GB допускаются.

Для локальных нейронок отдельно выставляется `AI_READY`: **YES** только для RTX 4060 Ti / 5060 Ti с подтверждёнными 16 GB и RTX 3090 non-Ti 24 GB. Версии Ti 8 GB и лоты без указания VRAM получают **NO**. RTX 3090 дешевле или за 13 000 NOK дополнительно помечается `PRICE_SUSPICIOUS`.

Неполные описания допускаются с `CPU: CHECK`, `RAM: CHECK`, `SSD: CHECK`. GPU обязателен и должен быть не слабее RTX 3060 Ti. Явные `uten/mangler/without/no/без` перед комплектующим → `MISSING_COMPONENT`; `kan utvides med mer RAM` не считается отсутствием. Причина `SPECS_INCOMPLETE` удалена.

Остальные общие баны сохраняются. В письме сначала идут AI-ready, затем остальные; внутри каждой группы порядок AM5 → BEST_IN_BUDGET → VALUE. При наличии AI-ready их количество указывается в теме письма.

При нуле кандидатов после 20:00 Europe/Oslo отправляется не более одного дневного дайджеста со статистикой прогона. Подробности — в `AUDIT.md`.

## Локально

```bash
npm ci
DRY_RUN=true node src/pc-index.js
```

Dry-run не требует секретов, не отправляет письма и не изменяет `data/seen_pc.json`.

Для реального запуска нужны `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `TARGET_EMAIL` и `ENABLE_EMAIL=true`:

```bash
node src/pc-index.js
```

## GitHub Actions

Workflow `.github/workflows/finn-pc-radar.yml`, cron `19,49 * * * *`.

- `dry_run=true` — только парсинг, без писем и записи состояния.
- `test_email=true` — только SMTP-проверка и тестовое письмо на `TARGET_EMAIL`.
- `DAILY_DIGEST=true` и `DIGEST_HOUR=20` действуют по умолчанию.
