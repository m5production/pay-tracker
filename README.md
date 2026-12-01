# Pay Tracker

Монорепозиторий Pay Tracker: backend, frontend, API contracts, deployment configuration и документация.

## Структура

```text
apps/
  api/               NestJS backend и worker
  web/               React/Vite frontend
packages/
  contracts/         OpenAPI contract и общие типы контрактов
deploy/              development и production deployment configuration
docs/                бизнес-требования, глоссарий и план разработки
```

## Требования для локальной разработки

- Node.js 26.13.1 или новее ветки 26 LTS;
- pnpm 12.23.0, рекомендуется включить через Corepack;
- Docker и Docker Compose для PostgreSQL, MinIO и Mailpit;
- свободные localhost-порты `5173`, `8000`, `5432`, `9000`, `9001`, `1025` и `8025`.

## Локальный запуск

### 1. Установите зависимости

```bash
corepack enable
corepack prepare pnpm@12.23.0 --activate
pnpm install
```

### 2. Подготовьте backend environment

```bash
cp apps/api/.env.example apps/api/.env
```

В `apps/api/.env` поменяйте `BOOTSTRAP_ADMIN_PASSWORD` на локальный пароль первого администратора. Для development обычно не нужно менять остальные значения:

- `DATABASE_URL` указывает на PostgreSQL из development compose;
- SMTP указывает на Mailpit;
- S3 настройки по умолчанию указывают на MinIO;
- `TOKEN_ENCRYPTION_KEY` не обязателен вне production, потому что используется development fallback key.

### 3. Запустите локальную инфраструктуру

```bash
pnpm dev:infra
```

Команда поднимает:

- PostgreSQL на `127.0.0.1:5432`;
- MinIO на `127.0.0.1:9000` и console на `127.0.0.1:9001`;
- Mailpit SMTP на `127.0.0.1:1025` и web UI на `127.0.0.1:8025`.

Перед миграциями дождитесь, пока PostgreSQL станет healthy:

```bash
docker compose -f deploy/docker-compose.dev.yml ps
```

Полезные команды:

```bash
pnpm dev:infra:logs   # логи PostgreSQL/MinIO/Mailpit
pnpm dev:infra:down   # остановить инфраструктуру
```

### 4. Примените database migrations

```bash
pnpm --filter @pay-tracker/api run migrate:deploy
```

`migrate:deploy` используется для запуска существующих миграций. `migrate:dev` нужен только при разработке изменений схемы БД.

### 5. Соберите backend и создайте первого администратора

```bash
pnpm --filter @pay-tracker/api run build
pnpm --filter @pay-tracker/api exec node --env-file=.env dist/bootstrap-admin.js
```

Bootstrap выполняется один раз. Если active admin уже существует, команда завершится как no-op. После первого входа администратор создаёт остальных пользователей через invitation-only flow.

### 6. Запустите приложение

Для полноценной локальной работы нужны три процесса в отдельных терминалах.

Терминал 1 — HTTP API:

```bash
pnpm dev:api
```

Терминал 2 — background worker:

```bash
pnpm dev:api:worker
```

Терминал 3 — frontend:

```bash
pnpm dev:web
```

Worker обязателен для полной функциональности: он обрабатывает email outbox, приглашения/reset-письма и scheduled background jobs.

### 7. Откройте приложение и сервисы

- Frontend: <http://localhost:5173>
- Backend API: <http://localhost:8000/api/v1>
- Healthcheck: <http://localhost:8000/api/v1/health/ready>
- Mailpit UI: <http://localhost:8025>
- MinIO console: <http://localhost:9001>
  - user: `pay_tracker_dev`
  - password: `pay_tracker_dev_password`

Frontend не требует отдельного `.env`: Vite проксирует `/api` на `127.0.0.1:8000`.

## Удалённый/production запуск

Production model: один VPS, Docker Compose, Caddy reverse proxy, managed PostgreSQL, Yandex Object Storage и внешний SMTP. Полный операционный checklist, включая backup/restore, observability, update/rollback и security verification, находится в `deploy/production-operations.md`.

> Важно: `deploy/docker-compose.yml` уже ожидает отдельный frontend image `ghcr.io/m5production/pay-tracker-web`, но production Dockerfile/static web server для `apps/web` пока не добавлен в репозиторий. До закрытия этого шага полный production compose можно запустить только если frontend image уже собран и опубликован внешним pipeline, либо после реализации frontend packaging.

### 1. Подготовьте VPS и DNS

1. Подготовьте Linux VPS с Docker и Docker Compose plugin.
2. Создайте DNS A/AAAA record для production domain, например `pay-tracker.example.com`, указывающий на VPS.
3. Для приложения откройте наружу только порты `80` и `443`. Они нужны Caddy для HTTP→HTTPS и automatic TLS certificate issuance. Административный доступ, например SSH, настройте отдельно по своей security policy.
4. Убедитесь, что API, worker и база данных не публикуют host ports наружу.

### 2. Подготовьте managed PostgreSQL

1. Создайте managed PostgreSQL database.
2. Создайте отдельного пользователя приложения с минимально необходимыми правами на database/schema.
3. Разрешите сетевой доступ с VPS.
4. Включите automated backups и, если provider поддерживает, PITR. Минимальный рекомендуемый retention — 14 дней.
5. Сохраните `DATABASE_URL` для `deploy/.env`.

### 3. Подготовьте Yandex Object Storage

1. Создайте private bucket для receipt files.
2. Запретите public access.
3. Создайте access key/secret key с правами только на нужный bucket.
4. Включите object versioning и lifecycle rules в соответствии с `deploy/production-operations.md`.
5. Настройте backup/replication объектов в отдельный private backup bucket или эквивалентный scheduled backup.

### 4. Подготовьте SMTP

Создайте account у внешнего SMTP provider и сохраните host, port, username, password и sender address для `deploy/.env`.

### 5. Подготовьте container images

Production compose использует immutable image tags или digests из GHCR. `latest` использовать нельзя.

Backend API и worker используют один image. При отсутствии CI image можно собрать и опубликовать из корня репозитория:

```bash
export API_VERSION='replace-with-immutable-tag'

docker login ghcr.io
docker build \
  -f apps/api/Dockerfile \
  -t "ghcr.io/m5production/pay-tracker-api:${API_VERSION}" \
  .
docker push "ghcr.io/m5production/pay-tracker-api:${API_VERSION}"
```

Frontend image `ghcr.io/m5production/pay-tracker-web:${WEB_VERSION}` также должен существовать в registry до первого запуска. Для него нужен immutable tag/digest, соответствующий той же release version или совместимому release.

### 6. Подготовьте configuration на VPS

Склонируйте репозиторий или скопируйте каталог `deploy` на VPS. Затем:

```bash
cd deploy
cp .env.example .env
```

Заполните `deploy/.env` реальными production значениями:

- `NODE_ENV=production`;
- `DOMAIN` — production domain без `https://`;
- `WEB_VERSION` и `API_VERSION` — immutable tags/digests, не `latest`;
- `DATABASE_URL` — managed PostgreSQL;
- `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` — Yandex Object Storage;
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`, `SMTP_FROM` — внешний SMTP;
- `WEB_ORIGIN` — полный HTTPS origin, например `https://pay-tracker.example.com`;
- `TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte key.

Сгенерируйте `TOKEN_ENCRYPTION_KEY`:

```bash
openssl rand -base64 32
```

`deploy/.env` содержит production secrets и не должен коммититься.

Если GHCR packages являются private, выполните `docker login ghcr.io` также на VPS до `docker compose pull`.

### 7. Выполните первый controlled deploy

Из каталога `deploy` на VPS:

```bash
docker compose pull
docker compose --profile migrate run --rm migrate
docker compose up -d
```

Миграции запускаются только явно через профиль `migrate`. API и worker не должны silently применять migrations при старте.

### 8. Создайте первого администратора

Выполните один раз после первой успешной миграции. Не сохраняйте production password в `.env` и не передавайте его аргументом команды, чтобы он не попал в shell history:

```bash
cd deploy
read -r -s -p 'Bootstrap admin password: ' BOOTSTRAP_ADMIN_PASSWORD
printf '\n'
export BOOTSTRAP_ADMIN_PASSWORD
export BOOTSTRAP_ADMIN_EMAIL='admin@example.com'
export BOOTSTRAP_ADMIN_DISPLAY_NAME='Administrator'

docker compose run --rm --no-deps \
  -e BOOTSTRAP_ADMIN_EMAIL \
  -e BOOTSTRAP_ADMIN_DISPLAY_NAME \
  -e BOOTSTRAP_ADMIN_PASSWORD \
  api node dist/bootstrap-admin.js

unset BOOTSTRAP_ADMIN_PASSWORD BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_DISPLAY_NAME
```

Если active admin уже существует, bootstrap завершится как no-op.

### 9. Проверьте deployment

```bash
docker compose ps
curl -fsS "https://$(grep '^DOMAIN=' .env | cut -d= -f2-)/api/v1/health/ready"
docker compose logs --since 15m api
docker compose logs --since 15m worker
```

Минимальные проверки:

- `https://<DOMAIN>/` открывает frontend по HTTPS;
- `https://<DOMAIN>/api/v1/health/ready` возвращает успешный ответ;
- containers `caddy`, `web`, `api` и `worker` находятся в running/healthy состоянии;
- в worker logs нет повторяющихся pg-boss/outbox errors;
- наружу опубликованы только порты `80`/`443`;
- receipt bucket остаётся private;
- в logs нет secrets, tokens, passwords, hashes или file contents.

### 10. Обновление production

1. Зафиксируйте новые immutable `API_VERSION` и `WEB_VERSION` в `deploy/.env`.
2. Выполните:

   ```bash
   cd deploy
   docker compose pull
   docker compose --profile migrate run --rm migrate
   docker compose up -d
   ```

3. Проверьте health endpoint, worker logs, migration version, outbox backlog и отсутствие `5xx` anomalies.

Prisma migrations считаются forward-only. Rollback image возможен только если старая версия совместима с уже применённой schema; иначе используется restore из managed PostgreSQL backup/PITR по процедуре из `deploy/production-operations.md`.

## Проверки качества

```bash
pnpm lint          # Biome + Steiger
pnpm lint:code     # только Biome
pnpm lint:fsd      # только Steiger
pnpm typecheck     # TypeScript во всех packages/apps
pnpm test          # tests во всех packages/apps
pnpm build         # production build всех packages/apps
pnpm format        # автоформатирование через Biome
```

Biome проверяет JavaScript/TypeScript/JSON/CSS. Markdown и YAML не нужно mass-formatировать без отдельной задачи.

## Текущее состояние

Backend API, worker и React frontend уже созданы. Backend production packaging существует в `apps/api/Dockerfile`; production packaging frontend image ещё не завершён. Перед production запуском нужно либо добавить frontend Dockerfile/static web server в репозиторий, либо обеспечить сборку и публикацию `pay-tracker-web` image внешним release pipeline.
