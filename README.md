# FINN-PC-RADAR

Node.js-радар игровых ПК на Finn.no с отчётами на Gmail. Кресельный радар полностью удалён.

Три тира:

- **AM5** — DDR5 32/64 GB, итог до 13 000 NOK; до 16 000 NOK только TOP_TIER.
- **BEST_IN_BUDGET** — сильные AM4/Intel 12+, минимум 16 GB RAM, итог до 13 000 NOK.
- **VALUE** — Ryzen 3000/5000 или Intel 10/11 gen, минимум 16 GB RAM, итог до 11 000 NOK.

Во всех тирах действует единая планка GPU **не ниже RTX 3060 Ti**. RTX 2080 Ti и Arc B570/B580 допускаются; RTX 3060 и GTX 1080 Ti отсекаются. 8 GB VRAM само по себе больше не бан: RTX 3060 Ti 8 GB и RTX 4060 8 GB допускаются.

Неполные описания допускаются с `CPU: CHECK`, `RAM: CHECK`, `SSD: CHECK`. GPU обязателен и должен быть не слабее RTX 3060 Ti. Явные `uten/mangler/without/no/без` перед комплектующим → `MISSING_COMPONENT`; `kan utvides med mer RAM` не считается отсутствием. Причина `SPECS_INCOMPLETE` удалена.

Остальные общие баны сохраняются. В письме порядок: AM5 → BEST_IN_BUDGET → VALUE.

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
