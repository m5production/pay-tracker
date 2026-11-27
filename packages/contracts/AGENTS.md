# API Contracts — правила

## Контракт как источник истины

- `openapi.yaml` — исходный контракт HTTP API. Backend implementation и generated frontend client должны следовать ему.
- Изменения API сначала отражай в OpenAPI, затем реализуй backend/frontend.
- Не делай breaking changes без явного решения пользователя. Предпочитай additive changes.
- Base path — `/api/v1`; версия API меняется только при несовместимых изменениях.

## Соглашения

- JSON field names — lowerCamelCase.
- Enum values — lower-case. Lifecycle/status enums должны точно совпадать со списками ниже; для новых enums последовательно используй lower_snake_case и не смешивай стили внутри одного enum.
- Money fields — integer minor units с явным именем (`amountMinor`); запрещены floating point amounts.
- Calendar dates — string format `date`; instants — string format `date-time` в UTC.
- IDs не должны раскрывать лишнюю информацию; используй стабильные opaque IDs/UUID, если требования не задают иное.
- Явно различай `nullable` и optional fields. Не используй `null` там, где поле должно отсутствовать.

## Ошибки и безопасность

- Ошибки описывай как RFC 9457 Problem Details (`application/problem+json`) с machine-readable `code`.
- Не описывай и не возвращай stack traces, internal SQL, secrets, password/token values.
- Отражай authorization semantics в contract: authenticated endpoints и role/member restrictions должны быть понятны из operation descriptions/security.
- Для create contribution предусмотри idempotency mechanism (`Idempotency-Key` header или эквивалент), чтобы retry не создавал duplicate contribution.
- File upload/download contract должен явно фиксировать ограничения MIME/size и не использовать public object URLs, если доступ author-only/moderator-only.

## Статусы и термины

- Collection statuses: `draft`, `active`, `completed`, `cancelled`.
- Contribution statuses: `pending`, `confirmed`, `rejected`, `revoked`.
- Используй только glossary terms: `collection`, `member`, `contribution`, `note`, `receipt`.
