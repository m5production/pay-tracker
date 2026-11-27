# Backend API — Architectural Rules

## Stack and application shape

- NestJS 12 + Fastify 5, TypeScript, PostgreSQL, Prisma 7.
- This is a modular monolith. Do not extract services, message brokers, or separate databases without an explicit user decision.
- The HTTP API and worker share one codebase and one Docker image; the worker runs through a separate command.
- Background processing uses `pg-boss`. Email is sent through a transactional outbox, not directly from a business transaction.

## Code layers

- Controllers are thin: HTTP parsing, status codes, and calls to application services.
- Application services orchestrate use cases, transactions, authorization policy checks, and audit events.
- Non-trivial domain policy logic must be separated from NestJS decorators and Prisma details.
- Repositories/Prisma queries must not contain HTTP exceptions.
- Do not mix webhook/email/file-storage side effects with a DB transaction; use the outbox.

## Security

- Authentication uses server-side opaque session cookies with HttpOnly, Secure, and SameSite. Do not use stateless JWT and do not store access tokens in localStorage.
- Passwords are stored only as Argon2id hashes; invitation/reset tokens are stored as hashes.
- Cookie-based mutation endpoints require CSRF protection.
- Every action checks authorization server-side through centralized policy/guard logic. For inaccessible private resources, prefer `404` when requirements say not to reveal resource existence.
- Never log passwords, password hashes, session tokens, invitation/reset tokens, file contents, or secrets.

## Data and transactions

- Money uses integer kopecks (`amountMinor` or the equivalent name from the contract), never floating point.
- Calendar dates use date-only strings/columns; timestamps use UTC timestamptz.
- Multiple related changes are executed in one database transaction.
- The audit log is written in the same database transaction as the business change and is immutable.
- State transitions (`draft→active`, `pending→confirmed`, etc.) use conditional updates checking the current status/version, not unprotected read-then-write.
- A database partial unique index must guarantee at most one active contribution (`pending`/`confirmed`) per `(member, stage/collection)`; do not rely only on application validation.
- If Prisma cannot express constraint/index/transaction semantics precisely, use a raw SQL migration or controlled raw query.

## Files and external services

- PostgreSQL stores only receipt metadata; production file bytes are stored in Yandex Object Storage. Do not use local/server filesystem as primary receipt storage.
- Uploads are limited to 10 MB; validate content type and magic bytes. Do not trust only the MIME header.
- Receipt downloads/streams always pass an authorization check.
- SMTP, S3, and PostgreSQL are configured through environment variables; never commit secrets.

## API behavior

- The implementation must match `packages/contracts/openapi.yaml`. If implementation and contract disagree, update/agree on the contract first, then change the code.
- Return errors in the machine-readable format defined by the contract; do not expose internals, stack traces, or secrets.
