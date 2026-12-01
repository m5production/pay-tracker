# API Contracts — Rules

## Contract as the source of truth

- `openapi.yaml` is the source HTTP API contract. The backend implementation and generated frontend client must follow it.
- Reflect API changes in OpenAPI first, then implement backend/frontend changes.
- Do not make breaking changes without an explicit user decision. Prefer additive changes.
- Base path: `/api/v1`; the API version changes only for incompatible changes.

## Conventions

- JSON field names use lowerCamelCase.
- Enum values are lower-case. Lifecycle/status enums must exactly match the lists below; for new enums, consistently use lower_snake_case and do not mix styles within one enum.
- Money fields use integer minor units with an explicit name (`amountMinor`); floating point amounts are forbidden.
- Calendar dates use string format `date`; instants use string format `date-time` in UTC.
- IDs must not expose unnecessary information; use stable opaque IDs/UUIDs unless requirements say otherwise.
- Clearly distinguish `nullable` and optional fields. Do not use `null` where the field should be absent.

## Errors and security

- Describe errors as RFC 9457 Problem Details (`application/problem+json`) with a machine-readable `code`.
- If the client must distinguish semantically different failures, provide distinct machine-readable `code` values or explicitly documented structured error fields. Human-readable `detail` is not a stable branching contract for frontend behavior.
- Do not describe or return stack traces, internal SQL, secrets, passwords, or token values.
- Reflect authorization semantics in the contract: authenticated endpoints and role/member restrictions must be clear from operation descriptions/security.
- For create contribution, provide an idempotency mechanism (`Idempotency-Key` header or equivalent) so retries cannot create duplicate contributions.
- File upload/download contracts must explicitly define MIME/size restrictions and must not use public object URLs when access is author-only/moderator-only.

## Statuses and terms

- Collection statuses: `draft`, `active`, `completed`, `cancelled`.
- Contribution statuses: `pending`, `confirmed`, `rejected`, `revoked`.
- Use only glossary terms: `collection`, `member`, `contribution`, `note`, `receipt`.
