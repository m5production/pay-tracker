# Pay Tracker

Монорепозиторий Pay Tracker: backend, frontend, API contracts, deployment configuration и документация.

## Структура

```text
apps/
  api/               NestJS backend и worker
  web/               React/Vite frontend
packages/
  contracts/         OpenAPI contract и общие типы контрактов
deploy/              production deployment configuration
docs/                бизнес-требования и глоссарий
```

## Правила для AI-инструментов

Общие архитектурные правила находятся в корневом `AGENTS.md`. Более конкретные правила лежат рядом с кодом: `apps/api/AGENTS.md`, `apps/web/AGENTS.md`, `packages/contracts/AGENTS.md` и `deploy/AGENTS.md`. Перед изменением доменной логики также нужно сверяться с `docs/glossary.md` и `docs/requirements/`.

## Требования

- Node.js 26.13.1 или новее ветки 26 LTS;
- pnpm 12.23.0, рекомендуется включить через Corepack.

```bash
corepack enable
corepack prepare pnpm@12.23.0 --activate
pnpm install
```

## Линтинг

- **Biome** — форматирование и базовый линтинг JavaScript/TypeScript/JSON/CSS.
- **Steiger** — контроль архитектуры frontend по Feature-Sliced Design.

```bash
pnpm lint          # Biome + Steiger
pnpm lint:code     # только Biome
pnpm lint:fsd      # только Steiger
pnpm format        # автоформатирование через Biome
```

## Текущее состояние

Сейчас создан каркас monorepo. Каталоги `apps/api` и `apps/web` зарезервированы под backend и frontend, но сами приложения ещё не сгенерированы. База данных в production предполагается managed, поэтому PostgreSQL не входит в `deploy/docker-compose.yml`.
