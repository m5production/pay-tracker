# Аудит backend Pay Tracker

Дата аудита: 2026-12-01
Область: `apps/api`, а также связанные с backend контракт `packages/contracts/openapi.yaml`, требования `docs/requirements`, threat model, миграции и тесты.

## Краткий вывод

Backend в целом реализован зрело и соответствует принятой архитектуре: модульный монолит NestJS + Fastify, серверные opaque-сессии, CSRF для cookie-based mutations, Argon2id, транзакционный outbox, immutable audit log на уровне БД, строгая валидация входных данных, целочисленное хранение денег и частичные уникальные индексы для действующих взносов.

Явных критических уязвимостей при статическом аудите не выявлено. Однако backend нельзя считать полностью соответствующим требованиям и контракту из-за трёх системных проблем:

1. **Audit log не покрывает часть обязательных событий** при массовом создании/изменении состава участников и этапов сбора.
2. **Реализация отстаёт от OpenAPI contract**: отсутствует collection-scoped audit endpoint, отсутствует export endpoint, не используется контрактный код `duplicate_active_contribution`.
3. **Текущий тестовый процесс создаёт ложное ощущение покрытия и не изолирует тестовые данные**: 40 из 59 тестов были пропущены без `TEST_DATABASE_URL`, а при наличии обычного `DATABASE_URL` integration tests могут писать тестовые данные в development database.

Оценка соответствия по областям:

| Область | Оценка | Комментарий |
|---|---|---|
| Архитектура | В основном соответствует | Modular monolith и слои соблюдены; политика видимости распределена и уже дала расхождения |
| Безопасность | Хороший baseline, требует точечных исправлений | Сильная модель сессий/токенов/uploads; есть race condition в lockout и документированные accepted risks |
| Соответствие OpenAPI | Частичное | Есть отсутствующие endpoints и неточные machine-readable error codes |
| Доменные инварианты | В основном соответствует | Хорошие DB constraints и conditional transitions; есть проблемы полноты audit и видимости для former staged member |
| Данные и транзакции | В основном соответствует | Unit of Work, atomic audit/outbox, миграции и constraints реализованы хорошо |
| Тестирование и эксплуатационная готовность | Частичное | Static checks проходят, но integration suite по умолчанию не выполняется, а test database isolation нарушена fallback на `DATABASE_URL` |
| Проектные конвенции | В основном соответствует | Терминология, boundaries, pinned versions, отсутствие `any`; есть локальные архитектурные отклонения |

## Методика

Проведён статический аудит:

- требования и глоссарий в `docs/requirements`, `docs/glossary.md`;
- архитектурные правила `AGENTS.md` и `apps/api/AGENTS.md`;
- OpenAPI contract `packages/contracts/openapi.yaml`;
- Prisma schema и SQL migrations;
- auth, admin, collections, members, contributions, receipts, notes, statistics, audit, database, worker и security modules;
- unit/integration tests и test scripts;
- `docs/security-threat-model.md` и эксплуатационная документация.

Аудит не является penetration test: не выполнялись активные эксплуатационные проверки против запущенного production-like окружения. Выводы основаны на анализе кода, контракта, миграций и результатах локальных проверок.

## Что реализовано хорошо

### Безопасность

- Пароли хешируются Argon2id с сильными параметрами (`memory=64 MiB`, `passes=3`, `parallelism=4`) в `apps/api/src/security/password-hash.ts`.
- Session token не хранится в БД в открытом виде: сохраняется SHA-256 hash; cookie устанавливается с `HttpOnly`, `Secure`, `SameSite=Lax`; реализовано sliding expiration на 12 часов (`apps/api/src/auth/session-auth.guard.ts`).
- Cookie-based mutation endpoints используют `CsrfGuard`; CSRF token связан с opaque session token и сравнивается через `timingSafeEqual`.
- Invitation/reset tokens являются opaque, в БД хранятся только hashes, используются одноразовые conditional updates при accept/confirm.
- Reset password отзывает активные сессии; change password ротает текущую сессию и отзывает остальные.
- Invitation/reset tokens в outbox payload зашифрованы AES-256-GCM; production требует явный 32-byte `TOKEN_ENCRYPTION_KEY`.
- Загрузки receipts ограничены 10 MiB, проверяются MIME и magic bytes для JPG/PNG/HEIC/PDF; файлы не доступны по public object URL и скачиваются только через авторизованный backend endpoint с `Content-Disposition: attachment`.
- Fastify logger redacts authorization/cookie/password/token fields; Problem Details не раскрывает stack traces, SQL и internals.
- CORS ограничен `WEB_ORIGIN`; helmet включён; body limit и multipart limit заданы явно.
- Rate limiting для auth/invitation/upload endpoints реализован и документирован в threat model.

### Данные, транзакции и консистентность

- `UnitOfWorkService` централизует DB transaction, audit write и outbox write; audit пишется в той же транзакции, что и бизнес-изменение.
- Audit payload проходит централизованный sanitizer, удаляющий пароли, hashes, tokens, object keys и содержимое файлов.
- На уровне PostgreSQL trigger запрещает `UPDATE`/`DELETE` для `audit_events`.
- Состояния collection/contribution меняются через conditional `updateMany`, а не небезопасный read-then-write.
- Инвариант «не более одного действующего contribution» enforced двумя partial unique indexes:
  - `(member_id)` для regular collection;
  - `(member_id, stage_id)` для staged collection.
- Деньги хранятся в integer minor units; `float`/`double` для денег не используются.
- Календарные даты и timestamps разделены; бизнес-правила используют UTC calendar date.
- Raw SQL используется точечно для row locks/advisory locks и параметризуется через Prisma tagged templates; признаков SQL injection не выявлено.

### Архитектура и конвенции

- HTTP API и worker разделяют codebase/image и запускаются разными entrypoints, как требует архитектура.
- Controllers в основном тонкие: parsing, guards, вызов application services.
- Входные DTO валидируются zod-схемами через `parseInput`.
- Код следует терминологии глоссария: `collection`, `member`, `contribution`, `note`, `receipt`.
- Backend dependencies находятся в `apps/api`, root package не содержит NestJS/Prisma/Vite/React; версии прямых dependencies pinned exactly.
- TypeScript strict mode используется; в исходниках backend вне generated Prisma client не найдено `any`.

## Findings

Критичность:

- **High** — нарушение Must-требования, security/audit control или системный риск приёмки.
- **Medium** — доменное/contract несоответствие с ограниченным, но реальным влиянием.
- **Low** — эксплуатационное, архитектурное или performance-улучшение.

### High-01. Audit log не фиксирует часть обязательных событий участников и этапов

**Статус:** нарушение Must-требования BR-AUD-01 и правила «audit log is written in the same database transaction as the business change».

Факты:

1. При создании collection участники массово создаются в `CollectionsService.create` (`apps/api/src/collections/collections.service.ts:512-516`), но пишется только событие `collection.draft_created` (`:519-527`). Отдельные события `collection.member_added` с указанием первого этапа участия не создаются, хотя для ручного добавления участника такое событие реализовано в `apps/api/src/collections/members.service.ts:156-168`.
2. При update collection этапы могут переписываться через `rewriteStagePlan` (`apps/api/src/collections/collections.service.ts:683-692`), а `startStageId` участников массово меняется через `updateMany` (`:694-710`). Эти изменения не порождают объектные события `collection.stage_added`, `collection.stage_updated`, `collection.stage_deleted` или `collection.member_start_stage_changed`; в журнал попадает максимум агрегированный `collection.updated` (`:713-727`).
3. Требования BR-AUD-01/таблица событий явно называют добавление участника с первым этапом, изменение первого этапа участия, добавление/изменение/удаление этапов обязательными событиями журнала.

**Влияние:** immutable audit log нельзя использовать как полный источник истины для расследования изменений состава и этапов. Даже если часть данных косвенно видна в diff collection snapshot, события не соответствуют требуемой объектной модели и не всегда позволяют однозначно восстановить, какой участник/этап изменился.

**Рекомендации:**

- В той же транзакции создания collection писать `collection.member_added` для каждого initial member, включая `startStageId`.
- При wholesale rewrite/update этапов писать объектные stage events по каждому добавленному/изменённому/удалённому этапу.
- При массовой корректировке `startStageId` писать `collection.member_start_stage_changed` для каждого затронутого member или пересмотреть доменное решение так, чтобы массового скрытого изменения не было.
- Добавить integration tests, которые проверяют точный набор audit events при create/update collection, а не только наличие одного агрегированного события.

### High-02. Отсутствует collection-scoped audit endpoint, требуемый контрактом и BR-AUD-05

**Статус:** несоответствие Must-требованию BR-AUD-05 и OpenAPI contract.

OpenAPI описывает `GET /collections/{collectionId}/audit/events` (`packages/contracts/openapi.yaml:976-997`) для просмотра журнала на карточке сбора moderator/admin. В backend `AuditController` реализует только глобальный `GET /audit/events` (`apps/api/src/audit/audit.controller.ts:32-38`). Route для collection-scoped audit отсутствует.

**Влияние:** frontend не сможет реализовать журнал на карточке сбора по контракту. Формально implementation не соответствует source of truth. Глобальный endpoint допускает фильтр `collectionId`, но это не эквивалентно отдельному контрактному endpoint с семантикой доступа к конкретному collection resource.

**Рекомендации:**

- Реализовать `GET /collections/{collectionId}/audit/events` с moderator/admin guard, проверкой существования/доступности collection и фильтрами из контракта.
- Добавить contract/integration tests на moderator/admin/user и на фильтрацию по периоду, автору и типу события.
- Если решение сознательно отменяется, сначала изменить OpenAPI и требования; не оставлять расхождение без решения.

### High-03. Текущий test workflow даёт false green и не изолирует integration database

**Статус:** высокий process/release risk.

Команда `pnpm --filter @pay-tracker/api test` завершается успешно, но в текущем окружении без `TEST_DATABASE_URL` пропускает почти все integration/security/concurrency tests:

```text
tests 59
pass 19
fail 0
skipped 40
```

Среди пропущенных — сценарии, которые в development plan отмечены как обязательные проверки завершения: login lockout, CSRF/session flow, concurrent contribution creation, audit immutability, outbox retry/dead-letter, receipt authorization, collection visibility projections и lifecycle transitions.

При этом `test:integration` является alias к `test` (`apps/api/package.json`), поэтому успешный выходной код не показывает, выполнялись ли integration tests вообще.

Дополнительно выявлено подтверждённое загрязнение local development database тестовыми данными. 01.12.2026 в сохранённом Docker volume `deploy_postgres-dev-data` обнаружено 1872 записи `users`; 1869 из них используют домен `example.test`, а оставшиеся 3 являются сгенерированными адресами вида `<uuid>@e.test`. Созданные записи имеют имена вида `transitions-user-<uuid>@example.test`, `replace-mod-<uuid>@example.test`, `col-admin-<uuid>@example.test` и timestamps предыдущих integration test runs.

Корневая причина: девять integration/e2e test files используют fallback `process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL` (например, `apps/api/test/collections.e2e.test.ts:20`, `apps/api/test/contributions.e2e.test.ts:11`, `apps/api/test/auth-users.e2e.test.ts:13`). Если тесты запускаются с `DATABASE_URL`, указывающим на development database, они выполняются против неё, а не против disposable test database. Test hooks закрывают application/database connections, но не очищают созданные domain records, потому что предполагают изолированную тестовую БД.

Это не только локальный cosmetic issue: тот же fallback позволяет случайно направить mutating integration tests на любую configured database. Даже без destructive cleanup тесты создают и изменяют доменные записи, влияют на bootstrap state, статистику, списки в UI и дальнейшие ручные проверки.

**Влияние:** регрессии в ключевых security/domain invariants могут пройти незамеченными, а development database может быть необратимо загрязнена массовыми тестовыми артефактами. Это особенно рискованно для findings High-01/High-02, concurrency-sensitive логики contributions и ручной приёмки, где ожидается контролируемое исходное состояние данных.

**Рекомендации:**

- Разделить scripts: `test:unit` должен работать без БД; `test:integration` обязан fail fast, если `TEST_DATABASE_URL` не задан.
- Убрать fallback на `DATABASE_URL` из integration/e2e tests: тесты должны использовать только явно заданный `TEST_DATABASE_URL`.
- Использовать отдельную disposable test database/schema; development database не должна считаться допустимой целью integration suite.
- В CI поднимать PostgreSQL/MinIO/Mailpit или их test equivalents и делать integration suite обязательной.
- Не считать контрольные пункты development plan выполненными на основании skipped tests.
- Добавить в CI явную проверку, что количество skipped integration tests равно нулю.

### Medium-01. Race condition позволяет обойти lockout после 5 неудачных попыток входа

**Статус:** частичное нарушение BR-AUTH-10.

В `AuthService.login` lockout вычисляется до проверки пароля отдельным read-only запросом (`apps/api/src/auth/auth.service.ts:87-113`), а failed attempt записывается позже в отдельной транзакции (`:429-468`). Между чтением последних attempts и вставкой новой записи нет row/advisory lock или атомарного счётчика для email.

При параллельных запросах несколько попыток могут одновременно увидеть состояние «ещё не заблокировано» и все пройти проверку пароля. В результате фактическое число попыток в окне может превысить заявленные 5 до блокировки.

**Влияние:** ослабление brute-force/password-spraying защиты. IP rate limit снижает риск, но не устраняет его полностью, особенно при distributed attack; threat model explicitly рассматривает такую атаку.

**Рекомендации:**

- Сериализовать login attempts по normalized email, например через transaction-scoped advisory lock (`pg_advisory_xact_lock` на stable hash email) или отдельную lock row.
- Проверку lockout и запись attempt выполнять в одной транзакции.
- Добавить concurrency integration test: параллельные failed logins не должны допускать больше попыток, чем предусмотрено BR-AUTH-10.

### Medium-02. Видимость чужих contributions для former staged member реализована несогласованно

**Статус:** нарушение/неоднозначное выполнение BR-MBR-07.

BR-MBR-07 требует: бывший участник многоэтапного сбора видит свои contributions всегда, а чужие — если это допускают текущие параметры видимости, но только до момента исключения.

В collection details projection это частично учтено: former staged member считается participating, действует cutoff по `removedAt`, а `canSeeMembers` может быть true (`apps/api/src/collections/collection-projection.ts:241-251`, `:263-274`).

Однако list endpoint формирует `participantCanSeeOthers` только для active member (`apps/api/src/contributions/contributions.service.ts:172-199`), поэтому former staged member получает только свои записи даже при включённой видимости участников. Похожее ограничение есть и в direct contribution access: после cutoff проверки доступ к чужой записи разрешается только если member active (`:147-157`).

**Влияние:** разные endpoints возвращают разную картину одного и того же права доступа. Это не утечка, а чрезмерное ограничение доступа, но оно нарушает доменное требование и делает authorization policy непредсказуемой.

**Рекомендации:**

- Выделить единую visibility policy для collection/list/detail/direct contribution access.
- В ней явно кодифицировать матрицу: active member, former regular member, former staged member, public non-member, moderator/admin.
- Добавить tests для former staged member при разных `visibilityMembers` и cutoff.

### Medium-03. Контрактный код `duplicate_active_contribution` не используется

**Статус:** несоответствие error contract.

OpenAPI explicitly выделяет machine-readable code `duplicate_active_contribution` (`packages/contracts/openapi.yaml:1086`) и указывает его для conflict semantics (`:1055`). Backend при дубликате действующего contribution возвращает generic `conflict`:

- application-level duplicate check: `apps/api/src/contributions/contributions.service.ts:297-304`;
- P2002 fallback: `:395-408`.

**Влияние:** frontend не может надёжно отличить duplicate active contribution от других conflict случаев без анализа human-readable `detail`, что запрещено конвенциями контракта как unstable branching contract.

**Рекомендации:**

- Ввести helper `duplicateActiveContribution()` и использовать его для обоих путей: pre-check и DB unique-index conflict.
- Убедиться, что P2002 action зависит от constraint name: идемпотентный retry по `(createdByUserId,idempotencyKey)` должен replay'ить результат, а duplicate `(member,stage)` должен возвращать `duplicate_active_contribution`.

### Medium-04. Authorization/visibility policy дублируется в нескольких слоях

**Статус:** архитектурное отклонение, уже приведшее к Medium-02.

Правила видимости реализованы независимо в нескольких местах:

- `collectionDetailsProjection` для карточки collection;
- `ContributionsService.list` для списка contributions;
- `visibleContribution` для direct access;
- receipt access и statistics имеют отдельные variants тех же правил.

Backend rules требуют server-side authorization через централизованную policy/guard logic. Текущая duplication повышает вероятность расхождений при каждом изменении visibility requirements.

**Рекомендации:**

- Ввести единый domain policy module, возвращающий capability set: `canViewCollection`, `canViewMembers`, `canViewOtherContributions`, `canViewAmounts`, `canViewReceipt`, `canViewNotes`, cutoff date.
- Использовать его во всех projections/list/direct access endpoints.
- Держать serialization отдельно от принятия authorization decision.

### Low-01. `GET /collections/{collectionId}/export` описан в контракте, но не реализован

OpenAPI содержит export endpoint (`packages/contracts/openapi.yaml:933-953`). В `StatisticsController` есть только `GET /users/me/statistics`; export controller/service отсутствует.

Требование BR-STAT-05 имеет приоритет Could, а описание контракта прямо разрешает реализацию после Must-scope, поэтому это не блокер 1.0. Однако пока endpoint остаётся в contract v1, implementation formally не полон.

**Рекомендация:** либо реализовать endpoint при переходе к Could-scope, либо явно пометить его как deferred в контрактной/релизной документации, чтобы не считать несоответствие дефектом текущего этапа.

### Low-02. N+1 query в списке collections

`CollectionsService.list` загружает page collections, затем для каждой строки отдельно считает active members (`apps/api/src/collections/collections.service.ts:434-443`). При `pageSize=100` это до 100 дополнительных SQL queries на request.

**Влияние:** при текущем масштабе риск небольшой, но это avoidable database load.

**Рекомендация:** заменить на один grouped query (`GROUP BY collection_id`) или subquery/join; добавить regression test/query count assertion, если в проекте появится такая практика.

### Low-03. Возможны orphaned S3 objects при падении процесса между put и commit/compensation

При temporary upload и replace объект сначала записывается в S3, затем создаётся/обновляется DB row. Ошибки в controlled flow компенсируются `cleanupUnreferencedObject` (`apps/api/src/receipts/receipts.service.ts:153-186`, `:225-279`). Но при crash процесса между S3 `put` и DB commit в БД может не появиться записи, по которой background cleanup сможет найти объект.

**Влияние:** не security vulnerability; это эксплуатационный cost/lifecycle risk и накопление мусора в bucket.

**Рекомендации:**

- Включить lifecycle policy для неиспользуемых temporary objects по возрасту/prefix, если модель ключей это позволяет.
- Либо добавить reconciliation job, который сопоставляет object keys в БД и bucket.
- Задокументировать accepted orphan rate и операционную процедуру очистки.

### Low-04. `DATABASE_URL` optional вне production и ошибка конфигурации проявляется поздно

`DATABASE_URL` optional в zod schema (`apps/api/src/config/app-config.ts:7`), а `DatabaseService` создаёт клиента только при наличии значения и выбрасывает `DATABASE_URL is not configured` при первом использовании. Для production отдельная проверка есть, поэтому эксплуатационный риск ограничен development/test.

**Рекомендация:** если поведение нужно только для unit tests, ввести явный test config/mocking mode; в development лучше fail fast при старте HTTP API/worker.

## Принятые остаточные риски, которые не считаются новыми findings

Эти риски уже зафиксированы в `docs/security-threat-model.md` и соответствуют текущим архитектурным решениям:

1. In-memory rate limiting рассчитан на один API process/container и сбрасывается при restart. При horizontal scaling потребуется shared rate limiter/store, но horizontal scaling вне текущей архитектуры.
2. Антивирусное сканирование receipt files отсутствует; файлы ограничены типом/размером, хранятся вне public web root и отдаются как attachment.
3. Backup/restore, bucket versioning/replication и restore drill являются обязательной operational настройкой вне кода приложения.
4. HTTPS терминируется на Caddy; backend проверяет production `WEB_ORIGIN`, но сам не управляет публичными сертификатами.

## Результаты проверок

Проверки выполнялись 2026-12-01 в локальном workspace:

| Команда | Результат |
|---|---|
| `pnpm lint` | pass |
| `pnpm typecheck` | pass |
| `pnpm --filter @pay-tracker/contracts validate` | pass |
| `pnpm --filter @pay-tracker/api test` | exit code 0; 19 passed, 40 skipped, 0 failed |
| `pnpm --filter @pay-tracker/api build` | pass |

Важно: успешный `test` нельзя интерпретировать как выполнение integration suite — см. High-03.

## Приоритетный план исправлений

1. **Закрыть audit completeness gap**: объектные audit events для initial members, mass stage rewrites и mass `startStageId` updates; добавить integration assertions.
2. **Синхронизировать backend и OpenAPI**: реализовать collection-scoped audit endpoint; использовать `duplicate_active_contribution`; явно решить статус export endpoint.
3. **Сделать integration suite обязательной и изолированной**: разделить unit/integration scripts, запретить fallback на `DATABASE_URL`, требовать отдельный `TEST_DATABASE_URL`, fail fast без него и включить suite в CI.
4. **Исправить login lockout race** и добавить concurrency test.
5. **Централизовать visibility/authorization policy** и выровнять list/detail/direct access semantics для former staged member.
6. После исправлений повторить полный набор: `pnpm lint`, `pnpm typecheck`, unit tests, integration tests с БД, API build, contract validation.

## Итоговая оценка

Backend имеет сильный security и data-consistency фундамент. Наиболее ценные практики уже внедрены не формально, а системно: transactional outbox, immutable audit trigger, server-side sessions, hashed tokens, conditional state transitions и DB-enforced contribution uniqueness.

До production-ready/contract-complete состояния остаётся устранить ограниченный, но важный набор несоответствий: полнота audit trail, два отсутствующих/неточных контрактных поведения, race condition lockout и обязательное выполнение integration tests. После их устранения архитектура backend будет хорошо соответствовать заявленным требованиям проекта без необходимости крупного рефакторинга.
