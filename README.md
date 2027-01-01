# FINN-PC-RADAR

Node.js-радар игровых ПК на Finn.no с отчётами на Gmail. Кресельный радар полностью удалён.

Три тира:

- **AM5** — любой Ryzen 7000/8000/9000, DDR5 32/64 GB; полные сборки с NVIDIA 12+ GB и известным SSD проходят до 16 000 NOK.
- **BEST_IN_BUDGET** — AM4 от 5700X, Intel i5-13600K+/i7-12700+/Core Ultra 5 245K+, минимум 32 GB RAM, итог до 13 000 NOK.
- **VALUE** — только неизвестный CPU с `CPU: CHECK`, консервативный итог до 11 000 NOK. Ryzen 3000/5500/5600 и Intel 10–11 gen отклоняются.

Неизвестная RAM проходит с `RAM: CHECK`. Исключение 16 GB действует для подтверждённых CPU из allowlist и топовых GPU, известного SSD и отсутствия других компромиссов; лот получает `UPGRADE_RAM`. 8 GB RAM всегда отклоняется с `RAM_BELOW_32`.

GPU оценивается по игровому классу **S/A/B**: S — топовые RTX/RX, A — производительные карты, B — базовый допуск, включая RTX 3080 с явными 10 GB. 8 GB для максимальных настроек и 1440p недостаточно: RTX 3060 Ti/3070/4060/4060 Ti 8 GB/5060 отклоняются с `GPU_8GB`; RTX 3080 без явных 10/12 GB требует уточнения VRAM. Полный allowlist классов приведён в `AUDIT.md`.

Письма сортируются **S → A → B**, внутри класса — по тирам. При наличии S-карт тема содержит `TOP-GPU: M`. Ryzen 5700X3D/5800X3D/7800X3D/9800X3D получает `CS2_BEAST: YES`, а RTX 3090 non-Ti за ≤13 000 NOK — `PRICE_SUSPICIOUS`.

Упоминания GPU в предложениях об отсутствии, прошлом использовании или возможности установки не считаются установленной картой. Явные `uten/mangler/without/no/без` перед комплектующим → `MISSING_COMPONENT`. Cepter и Greencom заблокированы; A520/H610 дороже 8 000 NOK → `CHEAP_PLATFORM`, слабые PSU → `WEAK_PSU`.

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
