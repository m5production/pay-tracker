# Backend API endpoint inventory и соглашения

Документ фиксирует baseline для этапа 0 backend-плана. Нормативный машиночитаемый контракт реализован в `packages/contracts/openapi.yaml`; при расхождении источником истины является OpenAPI contract, а этот документ обновляется.

## 1. Общие соглашения API

| Тема | Соглашение |
|---|---|
| Base path | `/api/v1` |
| Формат успешных ответов | JSON `application/json`, если иное не указано для upload/download/export |
| Имена полей | lowerCamelCase |
| Термины | Только `collection`, `member`, `contribution`, `note`, `receipt` |
| Идентификаторы | Стабильные opaque UUID; клиент не должен извлекать из них информацию |
| Даты | Calendar dates — строки `YYYY-MM-DD` без времени |
| Timestamps | `date-time` в UTC |
| Деньги | integer minor units в полях `amountMinor`; floating point запрещён |
| Пагинация | `page` с 1, `pageSize` по умолчанию 20, максимум 100; ответ содержит `items`, `page`, `pageSize`, `totalItems` |
| Сортировка | Только явно разрешённые сервером поля; произвольная сортировка запрещена |
| Ошибки | RFC 9457 Problem Details `application/problem+json` с полями `type`, `title`, `status`, `code`, опционально `detail` и `errors` для validation |
| Аутентификация | Opaque server-side session cookie |
| CSRF | Cookie-authenticated mutations требуют серверно выданный CSRF token в dedicated header; точный механизм фиксируется в OpenAPI |
| Идемпотентность | Создание contribution требует `Idempotency-Key`; повтор с тем же ключом не создаёт дубликат |
| Недоступные private resources | Возвращать `404`, если нельзя раскрывать существование ресурса |
| Concurrent editing | По Q-21 используется last-write-wins; optimistic locking в v1.0 не добавляется |
| Rate limiting | Обязателен для login, password reset, invitation acceptance и upload endpoints; параметры фиксируются на этапе hardening |

## 2. Стандартные error codes

Минимальный набор machine-readable `code`:

| Code | HTTP | Когда используется |
|---|---:|---|
| `validation_failed` | 400 | Невалидное тело, параметры или multipart payload |
| `unauthenticated` | 401 | Нет или недействительна session |
| `csrf_token_invalid` | 403 | Отсутствует/неверен CSRF token |
| `forbidden` | 403 | Пользователь аутентифицирован, но не имеет права действия, при этом существование ресурса можно раскрыть |
| `not_found` | 404 | Resource не найден или недоступен и его существование нельзя раскрывать |
| `conflict` | 409 | Нарушен доменный инвариант или текущий статус не позволяет действие |
| `duplicate_active_contribution` | 409 | Уже существует действующий contribution для member/collection/stage |
| `invalid_state_transition` | 409 | Недопустимый переход статуса |
| `idempotency_key_required` | 400 | Отсутствует обязательный `Idempotency-Key` |
| `payload_too_large` | 413 | Превышен размер тела или receipt |
| `unsupported_media_type` | 415 | Недопустимый тип receipt/content type |
| `rate_limited` | 429 | Слишком много попыток |
| `readiness_check_failed` | 503 | API запущен, но критические зависимости недоступны |
| `invitation_token_invalid` | 400 | Invitation token недействителен, истёк или уже не может быть использован |
| `password_reset_token_invalid` | 400 | Password reset token недействителен, истёк или уже использован |
| `last_admin_required` | 409 | Удаление или переназначение роли последнего активного администратора |
| `member_has_active_contribution` | 409 | Исключение member с действующим взносом в обычном сборе (BR-MBR-05) или перенос `startStage` позже этапа с действующим взносом (BR-MBR-13) |
| `member_already_exists` | 409 | Повторное добавление пользователя, уже являющегося активным или исключённым member |
| `email_already_used` | 409 | E-mail уже используется другим пользователем при изменении профиля или создании invitation |
| `internal_error` | 500 | Непредвиденная ошибка без раскрытия internals |

## 3. Endpoint inventory

Роль в колонке «доступ» описывает только верхний уровень. Точная политика дополнительно зависит от статуса collection, членства, visibility settings и ownership contribution/receipt.

### 3.1. System

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /health/live` | Проверка, что процесс запущен | public | операционное требование deploy |
| `GET /health/ready` | Проверка доступности критических зависимостей | public | операционное требование deploy |

### 3.2. Authentication and profile

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `POST /auth/login` | Вход по email/password, создание session cookie | public | BR-AUTH-05, BR-AUTH-09, BR-AUTH-10 |
| `POST /auth/logout` | Завершение текущей session | authenticated | BR-AUD-01/02 |
| `GET /auth/session` | Текущий пользователь, роль и CSRF/session metadata | authenticated | BR-USR-06 |
| `POST /auth/password-reset/request` | Запрос письма сброса пароля с одинаковым ответом для любого email | public | BR-AUTH-06/07/09 |
| `POST /auth/password-reset/confirm` | Установка нового пароля по одноразовому token, инвалидация sessions | public | BR-AUTH-06, NFR-SEC-03 |
| `POST /auth/password/change` | Смена пароля текущим пользователем с проверкой текущего пароля | authenticated | BR-AUTH-08 |
| `PATCH /users/me/profile` | Изменение имени для отображения текущего пользователя | authenticated | BR-USR-08 |
| `GET /users/directory` | Поиск активных пользователей для управления составом участников (до 20 записей) | moderator/admin | BR-MBR-01/02 |
| `POST /auth/invitations/accept` | Активация учётной записи по invitation token | public | BR-AUTH-01/03/09 |

### 3.3. Admin users and invitations

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /admin/users` | Список пользователей со статусами и ролями | admin | BR-USR-06 |
| `GET /admin/users/{userId}` | Детали пользователя | admin | BR-USR-06 |
| `PATCH /admin/users/{userId}/profile` | Изменение имени для отображения и/или e-mail пользователя | admin | BR-USR-08 |
| `PATCH /admin/users/{userId}/role` | Переназначение роли `user`/`moderator`/`admin` | admin | BR-USR-01/02 |
| `DELETE /admin/users/{userId}` | Мягкое удаление пользователя | admin | BR-USR-02/03 |
| `POST /admin/users/{userId}/restore` | Восстановление удалённого пользователя | admin | BR-USR-05 |
| `GET /admin/invitations` | Список приглашений | admin | BR-AUTH-02/04 |
| `POST /admin/invitations` | Создание и отправка приглашения | admin | BR-AUTH-01/02 |
| `POST /admin/invitations/{invitationId}/resend` | Повторная отправка с инвалидацией предыдущей ссылки | admin | BR-AUTH-04 |
| `POST /admin/invitations/{invitationId}/revoke` | Отзыв неиспользованного приглашения | admin | BR-AUTH-04 |

### 3.4. Collections and stages

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /collections` | Список collections, доступных текущему пользователю | authenticated | BR-VIS-01 |
| `POST /collections` | Создание draft collection | moderator/admin | BR-COL-01/02/04–08 |
| `GET /collections/{collectionId}` | Visibility-aware карточка collection | authenticated, зависит от доступа | BR-VIS-01…09 |
| `PATCH /collections/{collectionId}` | Редактирование описания и параметров с учётом lifecycle/editability | moderator/admin по статусу | BR-COL-11/12/14 |
| `POST /collections/{collectionId}/publish` | Публикация draft | moderator/admin | BR-COL-09/13 |
| `POST /collections/{collectionId}/complete` | Досрочное завершение active | moderator/admin | BR-COL-09 |
| `POST /collections/{collectionId}/cancel` | Отмена draft/active | moderator/admin | BR-COL-09/10 |
| `POST /collections/{collectionId}/stages` | Добавление будущего stage в staged collection | moderator/admin по статусу | BR-COL-12, BR-STG-01/03/05 |
| `PATCH /collections/{collectionId}/stages/{stageId}` | Изменение будущего stage | moderator/admin по статусу | BR-COL-12, BR-STG-03/05 |
| `DELETE /collections/{collectionId}/stages/{stageId}` | Мягкое удаление будущего stage | moderator/admin по статусу | BR-COL-12, BR-STG-03 |
| `POST /collections/{collectionId}/stages/preview` | Предложить weekly/monthly разбивку без сохранения | moderator/admin | BR-STG-04 |

### 3.5. Members

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /collections/{collectionId}/members` | Список members для управления сбором | moderator/admin | BR-MBR-01 |
| `POST /collections/{collectionId}/members` | Добавление active user в collection | moderator/admin по статусу | BR-MBR-01/02/09/11 |
| `PATCH /collections/{collectionId}/members/{memberId}` | Изменение `startStageId` | moderator/admin по статусу | BR-MBR-13 |
| `DELETE /collections/{collectionId}/members/{memberId}` | Исключение member с фиксацией автора/даты | moderator/admin по статусу | BR-MBR-04…07 |
| `POST /collections/{collectionId}/members/{memberId}/restore` | Возврат исключённого member | moderator/admin по статусу | BR-MBR-08 |

### 3.6. Contributions

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /collections/{collectionId}/contributions` | Visibility-aware список contributions collection | authenticated, зависит от доступа | BR-VIS-02…06 |
| `POST /collections/{collectionId}/contributions` | Создание contribution участником или moderator/admin; требует `Idempotency-Key`; при обязательном receipt содержит `receiptUploadId` | зависит от роли/членства/статуса | BR-PAY-01…06, BR-PAY-10…12 |
| `GET /contributions/{contributionId}` | Детали contribution с notes/receipt metadata, если разрешены | authenticated, зависит от доступа | BR-VIS-02…06 |
| `POST /contributions/{contributionId}/confirm` | Подтверждение pending contribution | moderator/admin по статусу collection | BR-PAY-07 |
| `POST /contributions/{contributionId}/reject` | Отклонение pending contribution | moderator/admin по статусу collection | BR-PAY-07 |
| `POST /contributions/{contributionId}/revoke` | Отзыв participant pending или снятие moderator/admin confirmed | зависит от роли/ownership/status | BR-PAY-08/09 |

### 3.7. Receipts

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `POST /receipt-uploads` | Temporary multipart upload receipt перед созданием contribution, максимум 10 МБ; возвращает `receiptUploadId` | authenticated | BR-PAY-02/15, NFR-FILE-01 |
| `PUT /contributions/{contributionId}/receipt` | Multipart замена одного receipt, максимум 10 МБ; разрешена только для `pending` contribution | author contribution или moderator/admin по правилам | BR-PAY-11/14, NFR-FILE-01 |
| `GET /contributions/{contributionId}/receipt` | Authorized download/stream receipt bytes | author contribution, moderator/admin | BR-PAY-13, NFR-SEC-05 |
| `GET /contributions/{contributionId}/receipt/metadata` | Имя, размер, content type и ID без раскрытия bytes | автор contribution, moderator/admin | BR-AUD-04, BR-PAY-13 |

Замечание: upload receipt выполняется через backend. Public object URLs не возвращаются.

### 3.8. Notes

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `POST /contributions/{contributionId}/notes` | Добавление note к contribution | moderator/admin по статусу collection | BR-CMT-01 |
| `PATCH /notes/{noteId}` | Редактирование note | moderator/admin по статусу collection | BR-CMT-02 |
| `DELETE /notes/{noteId}` | Мягкое удаление note | moderator/admin по статусу collection | BR-CMT-02 |

### 3.9. Statistics

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /users/me/statistics` | Личная статистика за период `from`/`to` | authenticated | BR-STAT-01…04 |
| `GET /collections/{collectionId}/export` | Экспорт сводки в CSV/XLSX | moderator/admin | BR-STAT-05, Could |

### 3.10. Audit

| Method/path | Назначение | Доступ | Связанные требования |
|---|---|---|---|
| `GET /audit/events` | Фильтруемый журнал; moderator видит только события collections/members/contributions/notes, admin — все | moderator/admin | BR-AUD-05/06/07 |
| `GET /collections/{collectionId}/audit/events` | Журнал конкретного collection на карточке | moderator/admin | BR-AUD-05/06 |

## 4. Локальное окружение разработки

Формат local dev:

| Компонент | Local dev | Production |
|---|---|---|
| PostgreSQL | container в `docker-compose.dev.yml` | external managed PostgreSQL |
| Receipt object storage | MinIO container | Yandex Object Storage |
| SMTP | Mailpit container | external SMTP service |
| API | процесс на host через `pnpm dev:api` или container при необходимости | Docker image `api` |
| Worker | процесс на host через `pnpm --filter @pay-tracker/api dev:worker` или container | тот же Docker image, command worker |
| Frontend | Vite dev server | static container за Caddy |

Правила local dev:

1. Development compose файл отделён от production `deploy/docker-compose.yml`.
2. В production compose PostgreSQL/MinIO/Mailpit не добавляются.
3. Local credentials являются явно учебными и не используются в production.
4. `.env` файлы с реальными значениями не коммитятся; коммитятся только `.env.example` файлы с placeholders.
5. Порты local services не публикуются наружу без необходимости; для локальной разработки достаточно localhost bindings.

## 5. Решения, закрытые до этапа 2

| ID | Решение |
|---|---|
| D-07 | Пользователь редактирует своё имя для отображения; admin может редактировать имя и e-mail любого пользователя. |
| D-08 | Receipt можно заменить, пока contribution находится в статусе `pending`; замену может выполнить author contribution, moderator или admin. |
| D-09 | На один email может существовать не более одного активного неиспользованного invitation; создание нового отзывает предыдущие неиспользованные. |
| D-10 | Обязательный receipt передаётся через temporary upload: сначала файл загружается в `POST /receipt-uploads`, затем contribution создаётся с `receiptUploadId`; contribution без обязательного файла не создаётся. |
