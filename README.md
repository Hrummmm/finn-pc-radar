# FINN Radar: кресла и игровые ПК

Два независимых Node.js-радара Finn.no с отчётами на Gmail:

- **FINN-CHAIR-RADAR** — эргономичные кресла из whitelist, география/доставка, скидки от 200 kr.
- **FINN-PC-RADAR** — два тира: AM5 + DDR5 32/64 GB и BEST_IN_BUDGET для сильных AM4/Intel 12+; итог до 13 000 NOK, а до 16 000 NOK — только AM5 TOP_TIER.

Gemini и Discord не используются. Подробная архитектура, фильтры и env — в `AUDIT.md`.

## Локально

```bash
npm ci
DRY_RUN=true node src/index.js       # кресла
DRY_RUN=true node src/pc-index.js    # ПК
```

Dry-run не требует секретов, не отправляет письмо и не изменяет `data/seen_chairs.json` / `data/seen_pc.json`.

Для реального запуска нужны `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `TARGET_EMAIL` и `ENABLE_EMAIL=true`:

```bash
node src/index.js
node src/pc-index.js
```

## GitHub Actions

- Кресла: `.github/workflows/finn-chair-radar.yml`, cron `9,39 * * * *`.
- ПК: `.github/workflows/finn-pc-radar.yml`, cron `19,49 * * * *`.

Оба доступны для ручного запуска; optional input `dry_run` отключает письмо, запись состояния и auto-commit. В Actions Secrets должны быть только Gmail-секреты, перечисленные выше.
