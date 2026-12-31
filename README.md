# FINN-PC-RADAR

Node.js-радар игровых ПК на Finn.no с отчётами на Gmail. Кресельный радар полностью удалён.

Три тира:

- **AM5** — DDR5 32/64 GB, итог до 13 000 NOK; до 16 000 NOK только TOP_TIER.
- **BEST_IN_BUDGET** — сильные AM4/Intel 12+, минимум 16 GB RAM, итог до 13 000 NOK.
- **VALUE** — Ryzen 3000/5000 или Intel 10/11 gen, минимум 16 GB RAM, итог до 11 000 NOK.

GTX 1080 Ti и RTX 2080 Ti допускаются в BEST_IN_BUDGET и VALUE. Запрет 8 GB VRAM и общие баны сохраняются. В письме порядок: AM5 → BEST_IN_BUDGET → VALUE.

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
