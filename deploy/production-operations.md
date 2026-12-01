# Production operations checklist

Этот checklist обязателен для запуска и обновления backend Pay Tracker 1.0. Production model: один VPS, Docker Compose, Caddy reverse proxy, managed PostgreSQL, Yandex Object Storage, внешний SMTP.

## 1. Подготовка secrets и окружения

1. Создайте managed PostgreSQL database и отдельного пользователя приложения с минимально необходимыми правами на database/schema.
2. Создайте private Yandex Object Storage bucket для receipts. Public access должен быть запрещён.
3. Подготовьте SMTP account/provider.
4. Скопируйте `deploy/.env.example` в `deploy/.env` и заполните реальные значения. `.env` не коммитится.
5. Сгенерируйте `TOKEN_ENCRYPTION_KEY`:

   ```bash
   openssl rand -base64 32
   ```

6. Проверьте, что:
   - `NODE_ENV=production`;
   - `WEB_ORIGIN` использует `https://`;
   - `DATABASE_URL` указывает на managed PostgreSQL;
   - `API_VERSION` и `WEB_VERSION` являются immutable release tags или digests, не `latest`;
   - в `deploy/.env` нет учебных значений из local dev compose.

## 1.5. Release frontend image

Frontend публикуется как отдельный immutable image `ghcr.io/m5production/pay-tracker-web` из корня репозитория:

```bash
docker build -f apps/web/Dockerfile -t ghcr.io/m5production/pay-tracker-web:<tag> .
docker push ghcr.io/m5production/pay-tracker-web:<tag>
```

- `<tag>` — immutable release tag или digest; `WEB_VERSION` в `deploy/.env` фиксирует его для deploy.
- `web` container не требует environment/secrets: это статическая сборка за nginx с SPA fallback.
- API image собирается и публикуется аналогично из `apps/api/Dockerfile` в `ghcr.io/m5production/pay-tracker-api:<tag>`.

## 2. Первый controlled deploy

Выполняется из каталога `deploy` на VPS:

```bash
cd deploy
docker compose pull
docker compose --profile migrate run --rm migrate
docker compose up -d
```

Важно:

- миграции выполняются только сервисом профиля `migrate` и только явной командой;
- `api` и `worker` не запускают migrations silently;
- при horizontal scaling в будущем нельзя запускать migration из каждой replica.

Проверка migration version:

```bash
psql "$(grep '^DATABASE_URL=' .env | cut -d= -f2-)" -Atc \
  "select migration_name from _prisma_migrations where finished_at is not null order by finished_at desc limit 1"
```


Примечание: Prisma 7.10.1 может печатать при install/generate warning о поддерживаемых версиях Node.js и обнаружении системного OpenSSL, потому что проект использует Node.js 26 по архитектурным правилам, а runtime SQL-доступ приложения идёт через `pg` driver adapter. Это не блокирующая ошибка: migration deploy из production image и runtime health/worker smoke обязаны проверяться при release. Если warning сопровождается ненулевым exit code или failed migration, release останавливается.

## 3. Bootstrap первого администратора

Выполнить один раз после первой миграции. Не храните пароль в `.env` и не используйте команду с паролем в shell history:

```bash
cd deploy
read -r -s BOOTSTRAP_ADMIN_PASSWORD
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

Ожидаемое поведение:

- если active admin отсутствует, bootstrap создаёт его и пишет audited system event;
- если active admin уже существует, команда завершается как no-op;
- после первого входа admin должен отправлять приглашения через обычный admin flow.

## 4. Update/rollback procedure

Update:

1. Зафиксируйте immutable `API_VERSION`/`WEB_VERSION` в `deploy/.env`.
2. `docker compose pull`.
3. Выполните `docker compose --profile migrate run --rm migrate`.
4. Выполните `docker compose up -d`.
5. Проверьте health/endpoints, worker logs и migration version.

Rollback:

- Prisma migrations считаются forward-only. Откат image на предыдущую версию допустим только если старая версия совместима с уже применённой schema.
- Если schema несовместима или данные повреждены, используйте restore из managed PostgreSQL backup/PITR. Restore в production выполняется только после объявления maintenance window.

## 5. Managed PostgreSQL backup/restore

Минимальная обязательная настройка:

1. Включить automated backups у managed PostgreSQL provider.
2. Retention: не менее 14 дней; если provider поддерживает PITR, включить PITR.
3. Backup schedule: ежедневно; PITR continuous, если доступен.
4. Доступ к backup/restore есть только у operator/admin group.
5. Не реже одного раза в квартал выполнять restore drill:
   - restore в отдельный temporary instance/database, не в production;
   - проверить, что последняя migration присутствует в `_prisma_migrations`;
   - проверить counts основных таблиц (`users`, `collections`, `contributions`, `audit_events`, `outbox_events`);
   - зафиксировать дату, версию backup, результат и время восстановления;
   - удалить temporary instance/database после проверки.

Контрольные SQL-команды после restore:

```sql
select migration_name, finished_at
from _prisma_migrations
order by finished_at desc
limit 5;

select
  (select count(*) from users) as users,
  (select count(*) from collections) as collections,
  (select count(*) from contributions) as contributions,
  (select count(*) from audit_events) as audit_events,
  (select count(*) from outbox_events) as outbox_events;
```

## 6. Receipt bucket lifecycle/versioning/backup

Для production bucket в Yandex Object Storage:

1. Public access запрещён; доступ только через backend authorization endpoint.
2. Включить object versioning, чтобы случайное overwrite/delete не приводило к безвозвратной потере.
3. Lifecycle rules:
   - abort incomplete multipart uploads через 7 дней;
   - noncurrent versions хранить минимум 90 дней, если модель угроз/стоимость не требует больше.
4. Настроить регулярное резервное копирование объектов: provider-native replication/sync в отдельный backup bucket или эквивалентный scheduled backup. Backup bucket должен быть private и по возможности находиться в отдельном security perimeter.
5. Раз в квартал выполнить restore drill для выбранного receipt object:
   - скачать объект из backup/replica в temporary location;
   - сверить размер и metadata с записью `receipts` в БД;
   - удалить temporary copy после проверки.

## 7. Observability checklist

Приложение пишет JSON logs в stdout/stderr. Docker Compose сохраняет их через container logging driver.

Что уже доступно:

- каждый HTTP request имеет `reqId` от Fastify;
- response logs содержат status code, поэтому error rate можно оценивать по доле `5xx`;
- worker start/stop, pg-boss errors, automatic completion и outbox failures пишутся в worker logs;
- outbox backlog/dead-letter состояние хранится в `outbox_events`;
- migration version хранится в `_prisma_migrations`.

Полезные команды:

```bash
docker compose logs --since 24h api
docker compose logs --since 24h worker
docker compose ps
curl -fsS "https://$(grep '^DOMAIN=' .env | cut -d= -f2-)/api/v1/health/ready"
```

Outbox backlog/dead-letter:

```sql
select status, count(*), min(created_at) as oldest_created_at, max(attempt_count) as max_attempts
from outbox_events
group by status
order by status;

select id, event_type, attempt_count, created_at, available_at, processed_at
from outbox_events
where status = 'failed'
order by created_at desc
limit 20;
```

Background jobs:

```sql
select name, state, count(*)
from pgboss.job
group by name, state
order by name, state;
```

Migration version:

```sql
select migration_name, finished_at
from _prisma_migrations
order by finished_at desc
limit 5;
```

Минимальные операционные проверки после deploy и затем ежедневно в первую неделю:

- `GET /api/v1/health/ready` возвращает `200`;
- `api` и `worker` containers находятся в running/healthy состоянии;
- в worker logs нет повторяющихся `pg-boss error` или outbox failures;
- нет `failed` outbox events без разбора;
- нет аномально растущего `pending` outbox backlog;
- последняя migration version соответствует release;
- доля `5xx` в API logs не растёт без объяснения.

## 8. Network/security verification

После каждого production deploy проверить:

- наружу опубликованы только порты Caddy `80`/`443`;
- API/worker не публикуют host ports;
- receipt bucket остаётся private;
- `https://<DOMAIN>/api/v1/health/ready` доступен, а HTTP отвечает redirect/политикой Caddy;
- `https://<DOMAIN>/` отдаёт HTML frontend (`web` container), а deep link вида `https://<DOMAIN>/collections/<id>` тоже возвращает `200` с `index.html` (SPA fallback), не 404;
- `WEB_ORIGIN` совпадает с production origin;
- secrets не записаны в image, git repository или audit/application logs.

## 9. Секреты и ротация

- `TOKEN_ENCRYPTION_KEY` нельзя менять без плана обработки уже созданных encrypted outbox payloads. Перед плановой ротацией дождитесь отсутствия `pending`/`processing` outbox events или примите, что старые одноразовые tokens в них могут стать недоступными для worker decryption.
- SMTP/S3/DB credentials ротируются через managed provider, затем обновляются в `.env` и выполняется controlled restart.
- После подозрения на компрометацию: отозвать credentials у provider, обновить `.env`, перезапустить services, проверить audit logs и outbox на аномалии.
