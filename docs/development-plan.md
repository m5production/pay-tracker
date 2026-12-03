# План разработки backend Pay Tracker

Документ является рабочим планом реализации backend и серверной части платформы Pay Tracker 1.0. Он составлен по [глоссарию](glossary.md), [бизнес-требованиям](requirements/00-overview.md), архитектурным правилам `AGENTS.md` и текущему состоянию репозитория.

Текущее состояние репозитория: backend API реализован по контракту OpenAPI v1 для auth/users/collections/stages/members/contributions/receipts/notes/statistics/audit/health. Реализованы PostgreSQL/Prisma schema и миграции, audit/outbox foundation, background jobs, bootstrap первого администратора, visibility-aware projections и security hardening. Production readiness описан в `deploy/production-operations.md`, threat model — в `docs/security-threat-model.md`.

## 1. Принципы выполнения

1. **Contract first.** Сначала изменяется `packages/contracts/openapi.yaml`, затем backend. Frontend позже использует только производные типы/клиент из контракта.
2. **M-приоритет раньше S/C.** Все требования с приоритетом Must обязательны для завершения версии 1.0. Should включаются в основной план, если они не меняют архитектуру. Could переносится в конец или в post-1.0.
3. **Авторизация только на сервере.** Любой endpoint сначала проверяет аутентификацию и централизованную политику доступа, затем выполняет use case.
4. **Атомарность.** Бизнес-изменение и запись audit log сохраняются в одной транзакции PostgreSQL. Письма и другие внешние side effects публикуются через transactional outbox.
5. **Никаких доменных додумок.** Если требование отсутствует, неоднозначно или противоречиво, реализация блокируется до решения пользователя. Технические решения фиксируются в этом документе или в ADR.
6. **Проверяемость.** Каждый этап завершается только после выполнения критериев приёмки и команд проверки.

## 2. Контроль выполнения

### 2.1. Статусы

| Статус | Значение |
|---|---|
| `не начат` | Работы по этапу не выполняются |
| `в работе` | Этап активно реализуется |
| `заблокирован` | Есть вопрос или зависимость, мешающая продолжать |
| `на проверке` | Код/контракт готовы, выполняется приёмка |
| `выполнен` | Все критерии этапа выполнены, проверки зелёные |

### 2.2. Ритм контроля

После каждого этапа фиксируется короткий отчёт:

- что реализовано;
- какие требования закрыты по ID;
- какие проверки запущены и их результат;
- какие отклонения от плана появились;
- какие вопросы или риски переносятся дальше.

Статус этапа меняется на `выполнен` только при выполнении всех пунктов раздела «Контроль завершения».

### 2.3. Минимальный набор проверок после изменений

```bash
pnpm lint
pnpm typecheck
pnpm --filter @pay-tracker/api test
pnpm --filter @pay-tracker/api build
```

Для изменений схемы БД дополнительно:

```bash
pnpm --filter @pay-tracker/api prisma:validate
pnpm --filter @pay-tracker/api migrate:dev
TEST_DATABASE_URL=postgresql://pay_tracker_dev:pay_tracker_dev_password@127.0.0.1:5432/pay_tracker_test pnpm --filter @pay-tracker/api test:integration
```

Для изменений контракта дополнительно:

```bash
pnpm --filter @pay-tracker/contracts validate
pnpm --filter @pay-tracker/contracts generate
```

Точные имена скриптов добавляются в `package.json` на этапе bootstrap; после этого этот раздел синхронизируется с реальными командами.

## 3. Подтверждённые решения для реализации домена

Эти решения зафиксированы после обсуждения и являются обязательными для реализации. Изменения в требованиях отражены в `docs/requirements/`.

| ID | Вопрос | Принятое решение | Статус |
|---|---|---|---|
| D-01 | Как создаётся первый администратор, если регистрация только по приглашению? | Одноразовый seed/CLI-скрипт с параметрами из переменных окружения; после создания первого активного admin скрипт становится no-op | принято |
| D-02 | Точный срок действия invitation | 7 дней | принято |
| D-03 | Срок жизни серверной сессии и наличие “remember me” | Сессия завершается после 12 часов неактивности и продлевается при активности; отдельный режим “remember me” отсутствует | принято |
| D-04 | Как определяется максимально допустимая `paymentDate`? | Backend использует только серверное текущее время UTC; `paymentDate` не может быть позже текущей calendar date UTC. Требование BR-PAY-11 обновлено соответственно | принято |
| D-05 | Способ загрузки receipt | В 1.0 multipart upload через backend endpoint; backend проверяет права, размер, MIME и magic bytes, затем сохраняет объект в S3. Скачивание только через авторизованный backend endpoint | принято |
| D-06 | Как хранятся роли? | У пользователя всегда ровно одна роль `user`, `moderator` или `admin`. Администратор переназначает роль одним из трёх значений; отдельного «снятия роли» нет. Права остаются накопительными: `admin` включает права `moderator` и `user`, `moderator` включает права `user` | принято |

Открытые вопросы из `docs/issues-and-proposals.md` отсутствуют; перечисленные выше архитектурные пробелы закрыты. Если одно из решений пересматривается, сначала обновляются требования и этот план, затем код.

Во время составления endpoint inventory были выявлены дополнительные пробелы требований. Решения подтверждены до этапа 2:

| ID | Вопрос | Принятое решение | Статус |
|---|---|---|---|
| D-07 | Кто может редактировать профиль пользователя и какие поля? | Пользователь редактирует своё имя для отображения; admin может редактировать имя и e-mail любого пользователя | принято |
| D-08 | Можно ли заменить уже загруженный receipt? | Можно, пока contribution находится в статусе `pending`; замену может выполнить author contribution, moderator или admin. После `confirmed`, `rejected` или `revoked` замена запрещена | принято |
| D-09 | Может ли существовать несколько одновременно активных invitations на один email? | Нет. Создание нового invitation на тот же email отзывает предыдущие неиспользованные invitations | принято |
| D-10 | Как создать contribution с обязательным receipt без промежуточного состояния без файла? | Используется temporary receipt upload: файл сначала загружается отдельным multipart endpoint и возвращает `receiptUploadId`; contribution создаётся JSON с этим ID. Backend создаёт contribution только при действительном, принадлежащем пользователю и неиспользованном upload. Непривязанные uploads очищаются фоново | принято |

## 4. Дорожная карта

| Этап | Название | Статус | Основной результат |
|---:|---|---|---|
| 0 | Scope baseline и технические решения | выполнен | Подтверждённый scope, endpoint inventory, решения D-01…D-10 |
| 1 | Backend bootstrap и локальная инфраструктура | выполнен | Запускаемый NestJS/Fastify API, worker entrypoint, тестовая инфраструктура |
| 2 | Полный OpenAPI contract v1 | выполнен | Согласованный контракт всех серверных endpoints |
| 3 | Схема PostgreSQL, Prisma, миграции, audit/outbox foundation | выполнен | Миграции, доменные ограничения целостности, append-only audit |
| 4 | Аутентификация, сессии, пользователи, приглашения и письма | выполнен | Рабочий invitation-only вход, администрирование пользователей, audit access и email outbox |
| 5 | Сборы и этапы | выполнен | CRUD/жизненный цикл collection и stage с доменными ограничениями |
| 6 | Участники сборов | выполнен | Управление member, исключение/возврат, первый этап участия |
| 7 | Contributions и receipts | выполнен | Отметки об оплате, статусные переходы, загрузка/выдача receipt |
| 8 | Notes и visibility-aware collection page | выполнен | Комментарии, список участников и итоги согласно настройкам видимости |
| 9 | Личная статистика и фоновые jobs | выполнен | Статистика пользователя, автоматическое завершение сборов |
| 10 | Security hardening, production readiness и приёмка | выполнен | Hardening, Docker image, deploy integration, regression-проверка |
| 11 | Интеграция frontend | в работе | Web SPA работает только через реализованный контракт |

## 5. Детализация этапов

### Этап 0. Scope baseline и технические решения

**Цель:** исключить реализацию неподтверждённой доменной логики.

Задачи:

- [x] Составить endpoint inventory по доменам: auth, users, collections, stages, members, contributions, receipts, notes, statistics, audit, health.
- [x] Сопоставить каждый Must-требование хотя бы одному endpoint, domain service, constraint или background job.
- [x] Подтвердить решения D-01…D-06.
- [x] Зафиксировать соглашения API: пагинация, сортировка, фильтры, идемпотентность, CSRF, формат ошибок RFC 9457, naming полей.
- [x] Определить формат локального окружения: PostgreSQL, MinIO, Mailpit только для local dev; production managed PostgreSQL/S3/SMTP не дублировать в compose.

Контроль завершения:

- [x] Нет Must-требований без ответственного этапа реализации.
- [x] Нет противоречий с glossary и статусами `draft/active/completed/cancelled`, `pending/confirmed/rejected/revoked`.
- [x] Пользователь подтвердил все блокирующие решения D-xx.
- [x] Изменения, если они вносились в документацию, проходят `pnpm lint`.

---

### Этап 1. Backend bootstrap и локальная инфраструктура

**Цель:** получить минимально запускаемый backend без доменной логики.

Задачи:

- [x] Создать `apps/api` на NestJS 12 + Fastify 5 + TypeScript strict mode.
- [x] Закрепить точные версии зависимостей в `apps/api/package.json`; не устанавливать backend-зависимости в root.
- [x] Добавить entrypoints `main.ts` для HTTP API и `worker.ts` для background worker из одного Docker image.
- [x] Настроить конфигурацию через environment variables с валидацией схемы на старте.
- [x] Реализовать `/api/v1/health/live` и `/api/v1/health/ready` в соответствии с текущим OpenAPI.
- [x] Добавить единый RFC 9457 error filter без утечки stack trace, SQL и секретов.
- [x] Добавить structured logging с request id и redaction секретов/паролей/токенов/cookies.
- [x] Настроить CORS только для разрешённого `WEB_ORIGIN`.
- [x] Добавить базовые security headers и body size limit для uploads.
- [x] Добавить unit/integration test setup и npm scripts: `dev`, `build`, `test`, `test:integration`, `typecheck`.
- [x] Добавить `docker-compose.dev.yml` или аналогичный local-only compose для PostgreSQL, MinIO и Mailpit, не изменяя production compose.
- [x] Добавить Dockerfile backend с production build и отдельной командой worker.

Контроль завершения:

- [x] `pnpm --filter @pay-tracker/api build` успешно.
- [x] `pnpm --filter @pay-tracker/api test` успешно.
- [x] `pnpm lint` и `pnpm typecheck` успешны.
- [x] `GET /api/v1/health/live` возвращает контрактный ответ.
- [x] `GET /api/v1/health/ready` корректно возвращает `503` без доступной БД и `200` с доступной БД.
- [x] В логах не выводятся cookies, пароли, токены и секреты.

---

### Этап 2. Полный OpenAPI contract v1

**Цель:** зафиксировать серверный API до реализации бизнес-логики.

Задачи:

- [x] Добавить security schemes: opaque session cookie и CSRF header/token для mutations.
- [x] Добавить общие schema components: `Problem`, пагинация, `User`, `Collection`, `Stage`, `Member`, `Contribution`, `Receipt`, `Note`, `AuditEvent`, enums.
- [x] Описать endpoints auth: login, logout, current session/profile, password reset request/confirm, password change.
- [x] Описать admin endpoints users/invitations/roles/delete/restore.
- [x] Описать endpoints collections/stages/members/contributions/receipts/notes/statistics/audit.
- [x] Явно описать идемпотентность создания contribution через `Idempotency-Key` или эквивалент.
- [x] Явно описать ограничения receipt upload: JPG/PNG/HEIC/PDF, максимум 10 МБ, один файл на contribution.
- [x] Описать machine-readable error codes для validation, authorization, conflict, not found, rate limiting, invalid state transition.
- [x] Описать семантику `404` для недоступных private resources, чтобы не раскрывать их существование.
- [x] Добавить генерацию TypeScript types/client для будущего frontend и compile-check сгенерированного кода.
- [x] Проверить соответствие naming терминам: только `collection`, `member`, `contribution`, `note`, `receipt`.

Контроль завершения:

- [x] OpenAPI проходит validate/lint без ошибок.
- [x] Нет floating-point money; все суммы — `amountMinor` integer.
- [x] Нет ручного дублирования API types в backend/frontend там, где типы можно вывести из контракта.
- [x] Каждый endpoint содержит security requirements и описание ролевых ограничений.
- [x] Пользователь или maintainer подтвердил контракт как baseline v1.

---

### Этап 3. PostgreSQL schema, Prisma, миграции, audit/outbox foundation

**Цель:** создать надёжную модель данных, которая сама защищает ключевые инварианты.

Задачи:

- [x] Подключить Prisma 7 и настроить миграции.
- [x] Спроектировать таблицы для users с одной enum-ролью, sessions, invitations, password reset tokens.
- [x] Спроектировать таблицы collections, stages, collection members, contributions, receipts, notes.
- [x] Спроектировать append-only audit log с actor, event type, object type/id, collection id, before/after payload, IP и User-Agent для auth-событий.
- [x] Спроектировать transactional outbox для email и background events.
- [x] Добавить soft delete поля там, где это требуется для users/members/contributions/notes; collections физически не удаляются.
- [x] Хранить money только в integer minor units с check constraint `amountMinor > 0` там, где сумма обязательна.
- [x] Хранить calendar dates как `date`, timestamps как `timestamptz` UTC.
- [x] Добавить уникальность e-mail без учёта регистра на уровне БД.
- [x] Хранить только hashes паролей, invitation tokens и reset tokens.
- [x] Добавить partial unique index, гарантирующий максимум один active contribution (`pending`/`confirmed`) на member для обычного сбора и на member+stage для staged collection.
- [x] Добавить необходимые indexes для списков сборов, участников, взносов, audit фильтров и statistics.
- [x] Реализовать Prisma transaction helper/unit of work, через который application services записывают бизнес-изменение и audit event атомарно.
- [x] Реализовать защиту audit log от update/delete на уровне приложения и, где возможно, database trigger/privileges.
- [x] Добавить controlled seed/bootstrap first admin по D-01.

Контроль завершения:

- [x] Миграции применяются на пустую БД и повторно проверяются на копии с данными.
- [x] Нарушение partial unique contribution index невозможно даже при параллельных insert.
- [x] Нельзя записать отрицательную или нулевую обязательную сумму.
- [x] Audit event создаётся в той же транзакции; rollback бизнес-изменения откатывает и audit.
- [x] Integration tests доказывают работу constraints и транзакций.
- [x] Prisma schema проходит validate/format, миграции не требуют ручных правок после `migrate dev` без необходимости.

---

### Этап 4. Аутентификация, сессии, пользователи, приглашения и письма

**Цель:** реализовать invitation-only доступ и администрирование учётных записей.

Задачи:

- [x] Реализовать opaque server-side session cookies: `HttpOnly`, `Secure`, `SameSite`, rotation/expiry по D-03.
- [x] Реализовать CSRF protection для cookie-based mutations.
- [x] Реализовать Argon2id hashing паролей и constant-time сравнение/verification через используемую библиотеку.
- [x] Реализовать login/logout/current user endpoints.
- [x] Реализовать блокировку входа после 5 неудачных попыток подряд на 15 минут по BR-AUTH-10.
- [x] Реализовать invitation create/resend/revoke/accept flow с одноразовыми hashed tokens.
- [x] Реализовать reset password request/confirm; одинаковый ответ для существующего и несуществующего e-mail.
- [x] После успешного reset password завершать все активные сессии пользователя.
- [x] Реализовать change password в профиле с проверкой текущего пароля.
- [x] Реализовать user profile/admin list/detail, переназначение роли `user`/`moderator`/`admin`, soft delete/restore.
- [x] Запретить удаление последнего администратора и переназначение его роли на `user` или `moderator`.
- [x] Запретить вход/reset/invitation acceptance для deleted user.
- [x] Реализовать SMTP adapter и email outbox worker: письма не отправляются внутри бизнес-транзакции напрямую.
- [x] Писать auth/user события в audit log, включая IP и User-Agent, без токенов и секретов.

Контроль завершения по требованиям: BR-AUTH-01…11, BR-USR-01…07, NFR-SEC-01…03, BR-AUD-01…05 для групп auth/users.

Проверки:

- [x] E2E: admin создаёт приглашение, пользователь активирует учётную запись, входит и выходит.
- [x] E2E: повторная отправка приглашения инвалидирует предыдущую ссылку.
- [x] E2E: reset password инвалидирует старые сессии.
- [x] E2E: deleted user не может войти/сбросить пароль/принять приглашение.
- [x] Security tests: mutation без CSRF отклоняется; cookie нельзя прочитать из JS по contract flags.
- [x] В audit/log/API responses отсутствуют пароли, hashes, tokens и secrets.

---

### Этап 5. Сборы и этапы

**Цель:** реализовать жизненный цикл и редактирование collection/stage.

Задачи:

- [x] Реализовать создание draft collection с параметрами по умолчанию.
- [x] Реализовать update collection с проверкой редактируемости полей до/с даты начала.
- [x] Реализовать publish draft с проверкой `startDate >= current UTC date`.
- [x] Реализовать cancel из draft/active и complete досрочно.
- [x] Реализовать automatic completion job как доменный переход, но сам scheduler подключается на этапе 9.
- [x] Реализовать staged collection: минимум 2 этапа, непрерывность этапов, границы дат, суммы по этапам.
- [x] Реализовать генератор предлагаемой разбивки на этапы weekly/monthly (BR-STG-04) как Should-функцию.
- [x] Реализовать conditional state transitions: нельзя опубликовать/завершить/отменить по устаревшему статусу после concurrent update.
- [x] Централизовать policy: moderator изменяет только draft/active; admin — любой статус.
- [x] Для недоступных private/draft resources возвращать `404` там, где нельзя раскрывать существование.
- [x] Писать все изменения collection/stage в audit log с before/after полей.

Контроль завершения по требованиям: BR-COL-01…14, BR-STG-01…06 частично, BR-AUD для группы collections.

Проверки:

- [x] Integration tests таблицы редактируемости параметров.
- [x] Integration tests переходов статусов и concurrent conditional updates.
- [x] Integration tests непрерывности/непересечения этапов.
- [x] E2E: create draft → edit → publish → complete/cancel.
- [x] Нельзя изменить locked parameters после startDate даже admin.

---

### Этап 6. Участники сборов

**Цель:** реализовать состав участников и правила исключения/возврата.

Задачи:

- [x] При создании collection добавлять всех активных пользователей по умолчанию.
- [x] Реализовать add/remove/restore member endpoints.
- [x] Запретить пользователю самостоятельно присоединяться или выходить из сбора.
- [x] Запретить добавление deleted user в новые сборы.
- [x] Реализовать запрет исключения из one-time collection при active contribution с объяснением причины.
- [x] Реализовать исключение из staged collection без удаления contributions и с сохранением доступа former member.
- [x] Реализовать возврат исключённого участника и повторный учёт прежних взносов в staged collection.
- [x] Реализовать `startStage` для staged collection: дефолт при создании/добавлении, изменение и запрет переноса позже этапа с active contribution.
- [x] Учесть former member visibility для BR-MBR-06/07 в authorization policy.
- [x] Писать события add/remove/restore/startStage change/refused removal в audit log.

Контроль завершения по требованиям: BR-MBR-01…13.

Проверки:

- [x] E2E: создание сбора автоматически включает активных пользователей.
- [x] E2E: нельзя удалить участника обычного сбора с active contribution; после reject/revoke можно.
- [x] E2E: former member staged collection сохраняет доступ и видит только допустимые данные.
- [x] E2E: нельзя поставить contribution для removed member.
- [x] Integration tests BR-MBR-11…13 по `startStage`.

---

### Этап 7. Contributions и receipts

**Цель:** реализовать отметки об оплате, их статусную модель и безопасное хранение receipt.

Задачи:

- [x] Реализовать create contribution участником для cashless payment со статусом `pending`.
- [x] Реализовать create contribution moderator/admin для любого разрешённого payment method со статусом `confirmed`.
- [x] Реализовать validate payment method: cash отмечают только moderator/admin; cashless доступен участнику только если разрешён.
- [x] Реализовать fixed/free amount logic: fixed сумма берётся из collection/stage; free сумма вводится и должна быть больше нуля.
- [x] Реализовать validate paymentDate по D-04: не позже текущей calendar date UTC на сервере; backend не принимает текущее время или часовой пояс клиента для этой проверки.
- [x] Запретить contributions до collection startDate, после endDate для participant/moderator и вне active collection, кроме прав admin по BR-PAY-12.
- [x] Запретить оплату future stage; разрешить текущий и прошедшие этапы начиная со startStage.
- [x] Реализовать confirm/reject/revoke transitions с conditional updates.
- [x] Реализовать participant revoke только собственной `pending` заявки.
- [x] Реализовать moderator/admin revoke только `confirmed` contribution.
- [x] Реализовать идемпотентное создание contribution, чтобы retry не создавал дубликат.
- [x] Полагаться на DB partial unique index как последний барьер от двух active contributions.
- [x] Реализовать receipt upload: limit 10 МБ, MIME allowlist, magic bytes validation, один receipt на contribution.
- [x] Реализовать фоновую очистку expired unused temporary receipt uploads.
- [x] Сохранять bytes в Yandex Object Storage/S3-compatible storage; в PostgreSQL только metadata.
- [x] Реализовать authorized receipt download/stream: только author contribution, moderators, admins.
- [x] Не возвращать public object URLs для receipts.
- [x] Писать создание/загрузку/confirm/reject/revoke в audit log; логировать только имя, размер и ID файла.

Контроль завершения по требованиям: BR-PAY-01…13, BR-STG-06…08, NFR-FILE-01, NFR-SEC-05.

Проверки:

- [x] Integration tests всех разрешённых и запрещённых status transitions.
- [x] Concurrency test: два параллельных create не создают два active contribution.
- [x] Retry с одним `Idempotency-Key` возвращает один и тот же результат без дубликата.
- [x] Upload принимает допустимые JPG/PNG/HEIC/PDF и отклоняет executable/oversized/wrong magic bytes.
- [x] Неавторизованный participant не получает receipt ни прямым endpoint, ни через leaked metadata.
- [x] E2E participant flow: submit → moderator confirm/reject.
- [x] E2E participant revoke pending и moderator revoke confirmed.

---

### Этап 8. Notes и visibility-aware collection page

**Цель:** реализовать комментарии и серверное формирование карточки сбора строго по настройкам видимости.

Задачи:

- [x] Реализовать add/edit/soft delete note для contribution.
- [x] Хранить предыдущие версии note только через audit before/after, не дублируя бизнес-таблицы без необходимости.
- [x] Реализовать collection list endpoint с фильтрацией доступных collections по роли/участию/видимости.
- [x] Реализовать collection detail endpoint, который возвращает разные projection для admin/moderator/member/former member/public non-member.
- [x] Реализовать видимость участников, сумм и комментариев строго по BR-VIS-02…06.
- [x] Реализовать public non-member projection строго по BR-VIS-07 без участников, статусов, сумм, итогов и комментариев.
- [x] Реализовать totals block: confirmed amount, pending amount, paid/unpaid counts, per-stage totals для staged.
- [x] Реализовать pending review list для moderator/admin.
- [x] Запретить утечку hidden members/amounts через ordering, counts, metadata, notes или ошибки.
- [x] Писать add/edit/delete note в audit log.

Контроль завершения по требованиям: BR-CMT-01…03, BR-VIS-01…09.

Проверки:

- [x] Matrix tests видимости: participants visibility off/on, amounts visibility off/on, comments visibility off/on.
- [x] Tests проекций для admin, moderator, member, former member one-time, former member staged, public non-member.
- [x] Contract tests гарантируют отсутствие запрещённых полей в restricted projection.
- [x] Totals tests: в итоги входят только confirmed contributions; pending показываются отдельно.

---

### Этап 9. Личная статистика и фоновые jobs

**Цель:** закрыть статистику и автоматические изменения состояния.

Задачи:

- [x] Реализовать personal statistics endpoint за выбранный период.
- [x] Учитывать пересечение периода collection dates и paymentDate contribution по BR-STAT-02.
- [x] Возвращать по каждому collection/stage статусы contributions и unpaid обязательные этапы с учётом `startStage`.
- [x] Возвращать total сумму только confirmed contributions пользователя.
- [x] Учитывать доступ former member по BR-MBR-06/07 и BR-STAT-04.
- [x] Принять решение по export collection summary в CSV/XLSX (BR-STAT-05): вынести в post-1.0 как Could, потому что состав сводки требует отдельного согласования, а требование имеет приоритет Could.
- [x] Подключить pg-boss worker и job schedule в одном codebase/image.
- [x] Реализовать daily automatic completion active collections в 00:00 UTC на следующий день после endDate.
- [x] Обеспечить idempotent повторный запуск jobs.
- [x] Реализовать outbox processor для email и dead-letter/retry policy без потери событий.

Контроль завершения по требованиям: BR-STAT-01…04, NFR-DATA-04. BR-STAT-05 имеет приоритет Could и перенесён в post-1.0.

Проверки:

- [x] Unit tests границ периода и UTC/date-only semantics.
- [x] Integration tests статистики для one-time и staged collections.
- [x] Job test: повторный запуск не создаёт duplicate audit events и не меняет уже completed/cancelled collection.
- [x] Outbox test: письмо отправляется только после commit бизнес-транзакции.

---

### Этап 10. Security hardening, production readiness и приёмка backend

**Цель:** довести backend до состояния, пригодного для production deployment.

Задачи:

- [x] Провести threat model auth/session/upload/admin endpoints.
- [x] Проверить rate limiting login/reset/invitation/upload endpoints.
- [x] Проверить security headers, CORS, body limits, upload limits, cookie flags и HTTPS assumptions за Caddy.
- [x] Настроить controlled database migration process: не запускать silently из каждой replica/container.
- [x] Настроить Docker image для api/worker с immutable release tags.
- [x] Проверить healthcheck в production compose и команду worker.
- [x] Настроить backup/restore procedure для managed PostgreSQL и lifecycle/versioning для receipt bucket как operational checklist.
- [x] Проверить observability: request id, error rate, worker failures, outbox backlog, migration version.
- [x] Провести regression security scan логов/API errors на отсутствие секретов, token values, passwords, hashes и file contents.
- [x] Подготовить seed/bootstrap production first admin по D-01.
- [x] Выполнить полный regression по Must requirements.

Контроль завершения:

- [x] Все Must-требования закрыты и промаркированы в traceability matrix.
- [x] Все проверки `lint/typecheck/test/build/integration` зелёные.
- [x] Docker image собирается и стартует локально против test PostgreSQL/MinIO/Mailpit.
- [x] Production compose не содержит PostgreSQL и использует immutable versions.
- [x] Нет критических/высоких security findings без документированного решения.
- [x] Проведена backend/API приёмка критических сценариев; browser end-to-end приёмка остаётся контрольной точкой этапа 11.

Примечание по приёмке: на этапе 10 она выполнена на backend/API уровне через regression/integration suite, production Docker smoke, controlled migration smoke и runtime worker smoke. Browser end-to-end приёмка невозможна до появления frontend.

---

### Этап 11. Интеграция frontend

Этот этап превращает готовый backend в пользовательский продукт: React/Vite SPA должен использовать только OpenAPI-generated contract, server-side authorization и cookie/CSRF authentication. Этап разбит на подэтапы 11.1–11.8. Каждый подэтап завершать отдельным коммитом; переходить к следующему только после зелёных `lint/typecheck/test/build` для затронутого scope.

#### 11.1. Frontend foundation и generated API client

**Цель:** создать архитектурно корректный каркас SPA и единый типобезопасный способ обращения к API.

Задачи:

- [x] Создать React 19 + Vite + TypeScript application в `apps/web` с exact pinned dependencies.
- [x] Настроить Mantine, TanStack Query, React Hook Form, Zod, routing, базовый responsive app shell и русскую локализацию интерфейса.
- [x] Настроить pragmatic FSD 2.x structure `app/pages/widgets/features/entities/shared`, public API slices и import boundaries.
- [x] Настроить Biome, Steiger, TypeScript typecheck и unit/component test infrastructure.
- [x] Добавить generation API types/client из `packages/contracts/openapi.yaml`; запретить ручное дублирование DTO.
- [x] Реализовать общий API transport: same-origin `/api/v1`, cookie credentials, CSRF header для mutations, обработка RFC 9457 Problem Details, безопасная query serialization и централизованное логирование без секретов.
- [x] Реализовать централизованные `shared/lib/dates` и `shared/lib/money`: calendar date boundaries, локальное отображение точных моментов начала/окончания приёма и integer minor units.
- [x] Настроить dev server/proxy для работы browser → local API без ручного копирования cookies/tokens.

Контроль завершения:

- [x] `apps/web` запускается против local dev API.
- [x] Generated OpenAPI types используются хотя бы в smoke session/profile query.
- [x] Нет ручных дубликатов API DTO и auth tokens в `localStorage`.
- [x] Biome/Steiger/typecheck/unit tests/production build frontend зелёные.

Примечание по реализации: API types и operation-based fetch client генерируются из `packages/contracts/openapi.yaml` через `openapi-typescript` и `@hey-api/openapi-ts`; generated artifacts не коммитятся и пересоздаются scripts `generate/typecheck/test/build`. Implementation generated client проверяется отдельным tolerant tsconfig, а frontend использует generated declaration files без ослабления собственного `exactOptionalPropertyTypes`.

#### 11.2. Authentication, session и личный профиль

**Цель:** закрыть вход, восстановление доступа, invitation-only registration и self-service account actions.

Задачи:

- [x] Реализовать session bootstrap, public/private route guards и корректный redirect после login/logout/session expiry.
- [x] Реализовать login/logout с отображением lockout/rate-limit Problem Details без раскрытия внутренних деталей.
- [x] Реализовать password reset request/confirm, включая одинаковый UX для существующих и несуществующих email там, где это требует backend contract.
- [x] Реализовать invitation acceptance и создание пароля по одноразовой ссылке.
- [x] Реализовать просмотр/редактирование собственного профиля и смену пароля с проверкой текущего пароля.
- [x] Обеспечить CSRF header для всех cookie-authenticated mutations через общий transport.
- [x] Реализовать русскоязычные loading/error/empty states и понятную обработку expired/invalid token links.

Контроль завершения:

- [x] Browser-сценарии login → session restore → logout и reset/invitation работают против real API.
- [x] CSRF rejection и expired session обрабатываются без потери введённых данных там, где это безопасно.
- [x] Auth tokens не сохраняются в `localStorage`/`sessionStorage`.
- [x] Component/integration tests auth flows зелёные.

Примечание по реализации: session как бизнес-сущность вынесена в `entities/session`; public/private guards и protected shell находятся в `app`, page-specific auth/profile forms остаются в `pages`, а переиспользуемый logout — в `features/auth/logout`. После login/invitation acceptance и password rotation frontend обновляет in-memory CSRF token из `SessionResponse`; при `csrf_token_invalid` выполняется controlled session refresh без сброса введённых данных. Browser-приёмка выполнена в headless Chrome против real API/dev PostgreSQL: успешные и ошибочные login, full reload session restore, logout, profile update, successful invitation acceptance, successful password reset confirm, password change и mutation после CSRF rotation.

#### 11.3. Admin users и invitations UI

**Цель:** дать администратору полный интерфейс управления пользователями и приглашениями.

Задачи:

- [x] Реализовать admin navigation и role-based UI guard только как UX-filter.
- [x] Реализовать users list с фильтрами, пагинацией, detail view и состояниями active/deleted.
- [x] Реализовать редактирование имени/email, переназначение роли `user/moderator/admin`, soft delete и restore.
- [x] Корректно отображать backend-ошибку защиты последнего активного администратора.
- [x] Реализовать invitations list/create/resend/revoke с состояниями pending/accepted/revoked/expired.
- [x] Показывать только данные, реально возвращаемые backend; не восстанавливать скрытую информацию из indirect metadata.

Контроль завершения:

- [x] Admin может выполнить invitation → acceptance → user management сценарий полностью в browser.
- [x] Не-admin не видит admin actions, а прямой переход на route корректно обрабатывается backend `403`.
- [x] Tests покрывают role reassignment, delete/restore, last-admin error и invitation actions.

Примечание по реализации: admin pages `admin-users`, `admin-user`, `admin-invitations` загружаются lazy; общие role/status labels, badges и admin user query keys вынесены в `entities/user`, повторяющиеся confirm dialog и pagination с русскими aria-label — в `shared/ui`, фильтры и страница хранятся в URL search params через `shared/lib/search-params`. Admin navigation показывается только admin как UX-filter; прямой переход на admin route выполняет запрос и показывает backend `403 forbidden`. Для различения ошибок без разбора `detail` контракт дополнен machine-readable codes `last_admin_required` (delete/demote последнего активного admin) и `email_already_used` (admin profile update и create invitation); backend возвращает их, unit tests проверяют code. `email_already_used` отображается как ошибка поля e-mail. Browser-приёмка выполнена в headless Chrome против real API/dev PostgreSQL/worker/Mailpit: admin login, admin navigation, invitation create, acceptance по ссылке из письма, отсутствие admin-навигации у нового user, поиск и detail user, редактирование имени/email, переназначение роли moderator, soft delete/restore, ошибки защиты последнего admin при удалении и понижении роли, resend/revoke invitation и ошибка email_already_used при приглашении существующего пользователя.

#### 11.4. Collections и stages UI

**Цель:** реализовать пользовательские сценарии создания, редактирования и lifecycle управления сборами.

Задачи:

- [x] Реализовать visibility-aware collections list и detail page на основе серверных projections.
- [x] Реализовать создание draft regular/staged collection, редактирование разрешённых полей и ограничения locked fields после `startDate` как UX-filter.
- [x] Реализовать publish/complete/cancel actions с confirmation dialogs и обработкой `409` concurrent transition.
- [x] Реализовать stage editor: добавление/изменение/удаление будущих этапов, суммы в minor units, непрерывность и границы дат.
- [x] Реализовать weekly/monthly stage preview перед применением разбивки.
- [x] Рядом с датами сбора и этапов показывать точный момент начала/окончания приёма в часовом поясе пользователя по NFR-UX-02.
- [x] Сделать формы и detail page адаптивными для мобильных браузеров.
- [x] Настроить precise TanStack Query invalidation для collection list/detail/stage-dependent данных.

Контроль завершения:

- [x] В browser работает `create draft → edit → stage preview/edit → publish → complete/cancel`.
- [x] Невозможные по состоянию actions скрыты/недоступны в UI, а backend `403/409/422` корректно отображаются.
- [x] Tests покрывают regular/staged forms, stage continuity errors, money/date conversion и lifecycle transitions.

#### 11.5. Members management UI

**Цель:** реализовать управление участниками сбора без нарушения visibility и contribution invariants.

Задачи:

- [x] Реализовать member list в collection detail с учётом роли и member visibility.
- [x] Реализовать добавление существующего активного пользователя в collection.
- [x] Реализовать исключение и восстановление участника с confirmation dialogs и отображением backend refusal по BR-MBR-05.
- [x] Реализовать выбор/изменение `startStage` для staged collection, включая запрет переноса позже этапа с active contribution.
- [x] Корректно отображать former members и visibility cutoff, не раскрывая hidden members/amounts через counts, ordering или metadata.

Контроль завершения:

- [x] Moderator/admin может добавить, исключить и восстановить участника в browser.
- [x] Participant видит member block только в пределах серверной visibility projection.
- [x] Tests покрывают add/remove/restore, `startStage` validation и отсутствие утечек hidden data.

#### 11.6. Contributions, receipts и notes UI

**Цель:** реализовать основной денежный workflow участника и moderator/admin review workflow.

Задачи:

- [x] Реализовать создание contribution из collection detail с `Idempotency-Key`, выбором payment method, суммы, `paymentDate` и этапа для staged collection.
- [x] Реализовать отображение contribution statuses `pending/confirmed/rejected/revoked` без использования термина `payment`.
- [x] Реализовать participant actions по созданию/отзыву contribution и moderator/admin actions confirm/reject/revoke по контракту.
- [x] Реализовать pending review list для moderator/admin.
- [x] Реализовать temporary receipt upload, привязку `receiptUploadId`, replacement и download только через authorized backend endpoint.
- [x] Реализовать client-side UX validation MIME/size как удобство, не заменяя server-side validation.
- [x] Реализовать notes create/edit/soft-delete с учётом visibility и ролей.
- [x] Обрабатывать upload/network errors и повторную отправку без duplicate contributions.

Контроль завершения:

- [x] Browser-сценарий contribution create → receipt upload → moderator confirm/reject работает end-to-end.
- [x] Retry/double click не создаёт duplicate contribution благодаря `Idempotency-Key`.
- [x] Receipt download доступен только через authorized endpoint и не использует public object URLs.
- [x] Tests покрывают transitions, idempotency, receipt validation errors и notes visibility.

#### 11.7. Personal statistics и audit UI

**Цель:** предоставить пользователю личную статистику, а admin/moderator — audit views.

Задачи:

- [x] Реализовать personal statistics page с выбором периода и корректной date-only boundary semantics.
- [x] Отображать confirmed total, contribution statuses по collections/stages и unpaid obligations с учётом `startStage`.
- [x] Корректно объяснять в UI, что `totalConfirmedAmountMinor` включает только confirmed contributions за выбранный период, а unpaid показывает текущие обязательства активного участника.
- [x] Реализовать global audit view для admin и collection audit view для admin/moderator с фильтрами и пагинацией.
- [x] Отображать audit events русскоязычно, не раскрывая secrets/tokens/passwords/hashes/file contents.
- [x] Не реализовывать CSV/XLSX export UI как Must, пока BR-STAT-05 не введён в release scope отдельным решением.

Контроль завершения:

- [x] Statistics UI совпадает с backend integration scenarios для периода, `paymentDate`, `startStage` и former member cutoff.
- [x] Audit view доступен по ролям и корректно обрабатывает `403` для user.
- [x] Tests покрывают period selection, totals explanation, unpaid list и audit role visibility.

#### 11.8. Frontend production packaging и browser acceptance

**Цель:** довести frontend до deployable состояния и провести полную end-to-end приёмку продукта.

Задачи:

- [x] Добавить production Dockerfile/static web server для `apps/web` в соответствии с deploy architecture: отдельный `web` container за Caddy, immutable base image versions/digests.
- [x] Проверить SPA fallback routing, `/` → frontend и `/api` → backend через Caddy.
- [x] Обновить deploy docs `.env.example`/operations checklist для `WEB_VERSION` и frontend image release.
- [x] Настроить browser E2E tests против local Docker environment: browser → API → PostgreSQL → worker → Mailpit/MinIO.
- [x] Провести browser acceptance критических Must-сценариев: invitation registration, login/reset, admin users, collection lifecycle, staged collections, members, contributions, receipts, notes, visibility, statistics и audit.
- [x] Проверить mobile viewport/adaptive layout и русскоязычность всех пользовательских экранов.
- [x] Проверить отсутствие терминов `payment/comment` в user-facing API/UI semantics и отсутствие auth tokens в browser storage.
- [x] Обновить traceability matrix: закрыть NFR-DATA-05/NFR-UX-01 и зафиксировать статус NFR-UX-02.

Контроль завершения:

- [x] Все пользовательские Must-сценарии доступны в русскоязычном адаптивном интерфейсе.
- [x] Frontend не использует `payment`/`comment` и не хранит auth tokens в localStorage.
- [x] Frontend production image собирается и работает за Caddy вместе с API/worker.
- [x] Browser E2E suite зелёный против API, DB, worker, email и file storage.
- [x] Steiger/Biome/typecheck/tests/build frontend зелёные.

## 6. Traceability matrix Must-требований

| Домен | Требования | Основной этап | Контроль | Статус Must для backend-приёмки |
|---|---|---:|---|---|
| Auth | Must: BR-AUTH-01…07, 09, 11, 12; Should: 08, 10 | 4 | E2E auth invitation/reset/login lockout/session expiry | закрыт |
| Users | Must: BR-USR-01…04, 06…08; Should: 05 | 4 | Admin users E2E + role reassignment/bootstrap tests | закрыт |
| Collections | BR-COL-01…14 | 5 | Lifecycle/update matrix tests | закрыт |
| Stages | Must: BR-STG-01…03, 05…08; Should: 04 | 5, 7 | Stage continuity + contribution eligibility tests | закрыт |
| Members | Must: BR-MBR-01…07, 09…13; Should: 08 | 6 | Member lifecycle E2E | закрыт |
| Contributions | BR-PAY-01…15 | 7 | Transition/concurrency/upload/access tests | закрыт |
| Notes | Must: BR-CMT-01, 03; Should: 02 | 8 | CRUD + visibility tests | закрыт |
| Visibility | BR-VIS-01…09 | 8 | Projection matrix tests | закрыт |
| Statistics | Must: BR-STAT-01…04; Could: 05 | 9 | Statistics integration tests; export отдельно как Could | закрыт |
| Audit | Must: BR-AUD-01…05, 07; Should: 06 | 3–10 | Transactional audit tests + access/filter tests | закрыт |
| Security | NFR-SEC-01…05 | 4, 7, 10 | Security regression checklist и threat model | закрыт для backend/deploy configuration; фактический HTTPS проверяется на VPS после deploy |
| Files | NFR-FILE-01 | 7 | Upload validation tests | закрыт |
| Data, backend-controlled | NFR-DATA-01…04, 06 | 3, 5, 7, 9 | Schema/API/job boundary tests | закрыт |
| Operations | NFR-OPS-01 (Should) | 10 | Backup/restore drill/checklist | не Must; operational checklist подготовлен |
| Browser/frontend presentation | NFR-DATA-05, NFR-UX-01; Should: NFR-UX-02 | 11 | Frontend/browser acceptance | закрыт для Must (NFR-DATA-05/NFR-UX-01); NFR-UX-02 (Should) реализован в формах и карточке сбора — точные моменты приёма в часовом поясе пользователя |

Примечание: все Must-требования, включая browser presentation requirements NFR-DATA-05 и NFR-UX-01, закрыты и промаркированы после завершения этапа 11 (browser acceptance против production-like docker environment).

### Актуализация 2026-12-03 (аудит соответствия)

Повторный аудит выявил и закрыл расхождения, не видимые по первичной приёмке:

- BR-COL-12/13: черновики редактируются независимо от наступившей даты начала (решение пользователя, глоссарий и требования обновлены).
- BR-AUD-01: добавлены события `member_added` при создании сбора и `member_start_stage_changed` при массовых переназначениях первого этапа; при удалении этапа участники переназначаются на покрывающий этап, исторические «висячие» ссылки исправлены миграцией.
- BR-AUTH-10: блокировка входа реализована сериализованным счётчиком (advisory lock) с момента пятой попытки; событие `auth.login_locked` пишется только при фактической блокировке.
- BR-PAY-11: дата оплаты принимается только в пределах периода сбора и не в будущем (Q-40).
- BR-STAT-01: будущие этапы и не начавшиеся сборы не считаются неоплаченными обязательствами (Q-39).
- BR-MBR-07 / BR-VIS: политика видимости взносов унифицирована (`contribution-visibility.ts`) для карточки сбора, списка и одиночного взноса; контракт возвращает `duplicate_active_contribution`.
- BR-STG-07 / BR-VIS-08 / BR-VIS-09: в интерфейсе доступна оплата прошедших этапов, выводятся итоги по этапам и отдельный список заявок на проверке; в контракт добавлено `viewerMembership`.
- Терминология: `visibility.comments` переименовано в `visibility.notes` по глоссарию (контракт, БД, backend, frontend).
- Интеграционные тесты изолированы: запуск только с явным `TEST_DATABASE_URL` на отдельной базе `pay_tracker_test`.

Открытые отклонения, не блокирующие Must-приёмку: `GET /collections/{id}/export` (BR-STAT-05, Could) не реализован; N+1 при подсчёте участников в списке сборов; HSTS отдаётся только для ответов API.

## 7. Критические пользовательские сценарии для финальной приёмки

1. Первый admin создан, отправил приглашение пользователю, пользователь активировал учётную запись и вошёл.
2. Admin назначил moderator; moderator создал draft collection, отредактировал и опубликовал его.
3. Participant заявил cashless оплату с receipt; moderator увидел pending заявку и подтвердил её.
4. Participant отозвал pending заявку; повторная заявка стала возможной.
5. Moderator отметил cash оплату участника сразу как confirmed.
6. Participant не видит чужие receipts и hidden fields при любых настройках visibility.
7. Для staged collection участник оплатил текущий и прошедший этап, но не future stage и не этап до своего `startStage`.
8. Из one-time collection нельзя исключить участника с active contribution; после reject/revoke можно.
9. Former member staged collection видит разрешённую историю, но не может ставить новые отметки.
10. После endDate active collection автоматически завершился в 00:00 UTC ровно один раз.
11. После completed/cancelled moderator может только просматривать, admin может выполнять разрешённые изменения.
12. Audit log содержит все бизнес-события без секретов и не может быть изменён через API.
13. Личная статистика показывает только допустимые пользователю collections/contributions и корректный total confirmed amount.

## 8. Риски и способы контроля

| Риск | Влияние | Контроль |
|---|---|---|
| Неполный OpenAPI приведёт к rework backend/frontend | Высокое | Этап 2 завершать до доменной реализации |
| Prisma не выразит partial unique/append-only semantics | Высокое | Разрешены controlled raw SQL migrations; тесты constraints обязательны |
| Сложность visibility projection приведёт к утечке данных | Критическое | Отдельные matrix/contract tests и запрет reconstruction из indirect data |
| Concurrent duplicate contributions | Высокое | Idempotency-Key + DB partial unique index + conditional transitions |
| HEIC magic bytes/формат сложно проверять надёжно | Среднее | Валидатор изолировать, покрыть fixtures, при невозможности надёжной проверки поднять вопрос до реализации |
| UTC date boundaries не совпадут с ожиданиями пользователей | Среднее | Централизованный date boundary module и явное отображение границ в frontend позже |
| Email/file side effects попадут в DB transaction | Высокое | Только transactional outbox; архитектурный review на каждом этапе |
| Audit before/after будет неполным | Высокое | Общий audit interceptor/helper в application service layer, а не ручные вызовы из controllers |

## 9. Рекомендуемый порядок старта

Первый implementation slice:

1. Этап 0: зафиксировать решения и endpoint inventory.
2. Этап 1: backend skeleton + health.
3. Этап 2: контракт auth/users минимального slice и затем полный контракт.
4. Этап 3: schema/migrations/audit/outbox.
5. Этап 4: auth/users end-to-end.
6. Далее доменные этапы строго в указанном порядке, потому что contributions зависят от members/stages, а visibility/statistics — от contributions.

Такой порядок даёт раннюю работающую вертикальную часть системы, но не жертвует ключевыми инвариантами: server-side authorization, transactional audit, exact money и database-enforced uniqueness.
