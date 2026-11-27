# Pay Tracker — правила для AI-агентов

Эти правила обязательны для любого кода в репозитории. В подкаталогах есть более конкретные правила: читай `AGENTS.md` рядом с изменяемым кодом.

## Источники истины

- Перед изменением доменного поведения прочитай `docs/glossary.md` и релевантный файл из `docs/requirements/`.
- Используй в коде, API и БД только термины из глоссария: `collection`, `member`, `contribution`, `note`, `receipt`. Не используй `payment` вместо `contribution` и `comment` вместо `note`.
- Не придумывай новые бизнес-правила. Если требования отсутствуют, неоднозначны или противоречат друг другу — остановись и уточни у пользователя.
- OpenAPI-контракт находится в `packages/contracts`; frontend не должен вручную дублировать API-типы, если их можно получить из контракта.

## Принятая архитектура

- Monorepo на TypeScript. Package manager — только `pnpm`; не используй `npm`, `yarn` или `bun` для зависимостей.
- Production runtime — Node.js 26 LTS. Не переводить backend на Bun без явного решения пользователя.
- Backend — модульный монолит NestJS + Fastify; frontend — React + Vite SPA; БД — PostgreSQL с Prisma.
- Не вводить микросервисы, Kubernetes, Kafka/RabbitMQ, Redis, GraphQL, MongoDB, Next.js или stateless JWT без явного одобрения пользователя.
- Background jobs — через `pg-boss` и PostgreSQL; email — через transactional outbox.
- Продакшен-БД — managed PostgreSQL; не добавлять PostgreSQL в production Docker Compose.

## Границы monorepo

- В корне держи только orchestration и общие инструменты: workspace scripts, lockfile, общие lint/type configs.
- Backend-зависимости и конфигурация — в `apps/api`; frontend-зависимости и конфигурация — в `apps/web`; API-контракты — в `packages/contracts`; deployment — в `deploy`.
- Не устанавливай React, NestJS, Prisma или Vite в корневой `package.json`.
- Используй pnpm workspace filtering (`pnpm --filter ...`) вместо запуска скриптов из произвольных каталогов.
- Фиксируй версии зависимостей точными версиями. Не добавляй свежие версии младше 7 дней без необходимости.

## Непреложные доменные инварианты

- Регистрация возможна только по приглашению.
- Авторизация проверяется только на сервере. UI-фильтрация и query-параметры не являются механизмом безопасности.
- Все бизнес-данные удаляются только через soft delete; физическое удаление возможно только если явно разрешено требованиями.
- Audit log неизменяем и пишется в той же транзакции БД, что и бизнес-изменение.
- Секреты, пароли, hashes, tokens и содержимое файлов никогда не попадают в audit log, логи или ошибки API.
- Деньги хранятся точно: integer minor units (kopecks), никогда `float`/`double`.
- `date` — календарная дата без timezone; timestamps — UTC.
- Статусы collection: `draft`, `active`, `completed`, `cancelled`.
- Статусы contribution: `pending`, `confirmed`, `rejected`, `revoked`.
- Receipt доступен только автору contribution, модераторам и администраторам, если требования не расширяют доступ явно.

## Рабочий процесс

- После изменений запускай минимум `pnpm lint`. Когда появятся приложения — также `pnpm typecheck` и релевантные тесты.
- Biome проверяет только JS/TS/JSON/CSS. Не форматируй массово Markdown/YAML и не переписывай документацию без явной задачи.
- Не совершай destructive git/database operations без явного подтверждения пользователя.
