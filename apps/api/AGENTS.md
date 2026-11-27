# Backend API — архитектурные правила

## Стек и форма приложения

- NestJS 12 + Fastify 5, TypeScript, PostgreSQL, Prisma 7.
- Это модульный монолит. Не выделяй сервисы, message brokers или отдельные БД без явного решения пользователя.
- HTTP API и worker используют одну кодовую базу и один Docker image; worker запускается отдельной command.
- Background processing — `pg-boss`. Email отправляется через transactional outbox, а не напрямую из бизнес-транзакции.

## Слои кода

- Controllers thin: HTTP parsing, status codes, calls to application services.
- Application services orchestrate use cases, transactions, authorization policy checks, audit events.
- Domain policy logic должна быть отделена от NestJS decorators и Prisma details, когда она нетривиальна.
- Repositories/Prisma queries не должны содержать HTTP exceptions.
- Не смешивай webhook/email/file-storage side effects с DB transaction; используй outbox.

## Безопасность

- Authentication — server-side opaque session cookies с HttpOnly, Secure, SameSite. Не использовать stateless JWT и не хранить access tokens в localStorage.
- Passwords — только Argon2id hashes; invitation/reset tokens хранятся как hashes.
- Для cookie-based mutation endpoints требуется CSRF protection.
- Каждое действие проверяет authorization server-side через централизованную policy/guard логику. Для недоступных private resources предпочитай `404`, если требования предписывают не раскрывать существование ресурса.
- Никогда не логируй password, password hash, session token, invitation/reset token, file contents или secrets.

## Данные и транзакции

- Деньги — integer kopecks (`amountMinor` или аналогичное имя из контракта), никогда floating point.
- Calendar dates — date-only strings/columns; timestamps — UTC timestamptz.
- Множественные связанные изменения выполняются в одной DB transaction.
- Audit log пишется в той же DB transaction, что и бизнес-изменение, и неизменяем.
- State transitions (`draft→active`, `pending→confirmed` и т.п.) выполняй conditional update с проверкой текущего status/version, а не read-then-write без защиты от race condition.
- Partial unique index БД обязан гарантировать не более одного active contribution (`pending`/`confirmed`) на `(member, stage/collection)`; не полагайся только на application validation.
- Если Prisma не выражает constraint/index/transaction semantics точно, используй raw SQL migration или controlled raw query.

## Файлы и внешние сервисы

- PostgreSQL хранит только metadata receipt; bytes хранятся в S3-compatible object storage.
- Upload ограничен 10 MB; валидируй content type и magic bytes. Не доверяй только MIME header.
- Receipt download/streams всегда проходят authorization check.
- SMTP, S3 и PostgreSQL настраиваются через environment variables; секреты не коммитить.

## API поведение

- Реализация должна соответствовать `packages/contracts/openapi.yaml`. При несоответствии сначала обнови/согласуй контракт, потом код.
- Ошибки возвращай в machine-readable формате согласно контракту; не раскрывай internals, stack traces или secrets.
