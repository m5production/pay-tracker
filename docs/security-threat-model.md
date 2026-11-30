# Threat model backend Pay Tracker 1.0

Документ фиксирует проверку auth/session/upload/admin endpoints для production readiness. Он описывает только backend trust boundaries; frontend не должен использоваться как security boundary.

## Область и assets

Защищаемые данные и функции:

- учётные записи, пароли и их hashes;
- opaque session tokens и CSRF tokens;
- одноразовые invitation/password reset tokens;
- роли `admin`/`moderator`/`user` и administrative actions;
- доменные данные collections/members/contributions/notes;
- receipt files и их metadata;
- immutable audit log;
- secrets для PostgreSQL, SMTP, S3 и token encryption.

Основные trust boundaries:

1. браузер пользователя → Caddy по HTTPS;
2. Caddy → API container внутри private Docker network;
3. API/worker → managed PostgreSQL;
4. API/worker → Yandex Object Storage;
5. worker → SMTP provider;
6. operator → VPS/Docker/managed services.

## Угрозы и митигации

| Угроза | Митигация в коде/конфигурации | Остаточный риск |
|---|---|---|
| Credential brute force и password spraying | Argon2id hashes; 5 неудачных попыток блокируют email на 15 минут; отдельный IP rate limit login; audit содержит успешные/неудачные попытки | Низкий. Распределённая атака с большого числа IP возможна, но стоимость повышается lockout/rate limit |
| Enumeration существующих email через reset password | Одинаковый ответ для существующих и несуществующих email; rate limit reset request | Низкий |
| Подбор invitation/reset token | Токены opaque и достаточной энтропии; в БД хранится SHA-256 hash; одноразовое использование; expiry 7 дней/1 час; resend инвалидирует предыдущую ссылку | Низкий |
| Компрометация outbox payload с token | Token в outbox payload зашифрован AES-256-GCM; ключ только в production env | Низкий при защите VPS/env |
| Session hijacking | Server-side opaque sessions; `HttpOnly`, `Secure`, `SameSite=Lax`; sliding expiration 12 часов; logout/reset/delete/change password отзывают или rotating sessions | Низкий. HTTPS обязателен на Caddy |
| CSRF против cookie authentication | Каждая cookie-based mutation требует `X-CSRF-Token`; token связан с opaque session token | Низкий |
| Privilege escalation | Server-side guards/policy checks для admin/moderator/user; защита последнего active admin; visibility projection на сервере | Низкий |
| Доступ к чужому receipt | Receipt bytes не имеют public object URL; download только через backend authorization; bucket private | Низкий |
| Malicious/oversized upload | Не более 10 МБ; один файл; MIME + magic bytes; разрешены JPG/PNG/HEIC/PDF; download использует `attachment` | Средний/низкий. Антивирусное сканирование не входит в 1.0, но active content не выполняется backend и отдаётся как attachment |
| API/database DoS | Fastify body limit; upload limit; IP rate limits для auth/reset/invitation/upload endpoints; параметризованные запросы | Средний. In-memory rate limit подходит для одного API container на одном VPS и сбрасывается при restart; при horizontal scaling потребуется shared store, но horizontal scaling запрещён текущей архитектурой без отдельного решения |
| IP spoofing для обхода rate limit | Production API не публикует host port; Fastify доверяет proxy headers только с loopback/link-local/private network адресов; Caddy является единственным входом | Низкий при соблюдении deployment network isolation |
| SQL injection | Prisma query builder/parameterized raw SQL; controlled raw migrations только для constraint/index semantics | Низкий |
| Audit tampering | Audit записывается в той же транзакции; database trigger запрещает `UPDATE`/`DELETE`; API не содержит mutation endpoints для audit | Низкий |
| Утечка secrets через audit/API/logs | Централизованная audit sanitizer; Fastify logger redaction для authorization/cookie/password/token fields; Problem Details не содержит stack traces/SQL; regression tests проверяют отсутствие secrets/token values | Низкий. Новые поля с секретами должны добавляться в sanitizer/redaction вместе с кодом |
| Контейнерная компрометация | Runtime container работает от пользователя `node`; secrets не копируются в image; production config требует явные secrets; dependencies pinned lockfile | Средний/низкий. Зависит от timely OS/image patching и защиты VPS |
| Потеря/повреждение БД или receipt objects | Managed PostgreSQL backups/restore drill и private versioned/replicated receipt bucket описаны в operational checklist | Средний до выполнения обязательной первоначальной настройки и restore drill |
| Неконтролируемая миграция схемы | API/worker не запускают migrations silently; `prisma migrate deploy` выполняется отдельным compose profile одной явной командой до rolling restart | Низкий |


## Rate limit policy

Rate limiting выполняется per client IP внутри API process. Для production topology client IP определяется через trusted proxy headers только когда непосредственный peer находится в loopback/link-local/private network; публичный direct peer не может подменять client IP через `X-Forwarded-For`.

Текущие fixed-window лимиты:

| Scope | Лимит |
|---|---:|
| `POST /auth/login` | 30 запросов / 15 минут |
| `POST /auth/password-reset/request` | 10 запросов / 15 минут |
| `POST /auth/password-reset/confirm` | 20 запросов / 15 минут |
| `POST /auth/password/change` | 20 запросов / 15 минут |
| `POST /auth/invitations/accept` | 20 запросов / 15 минут |
| create/resend admin invitations | 60 запросов / 15 минут |
| temporary receipt upload | 100 запросов / 15 минут |
| receipt replacement | 100 запросов / 15 минут |

При превышении API возвращает RFC 9457 Problem Details со статусом `429`, кодом `rate_limited` и header `Retry-After`.

## Security findings

Критических или высоких findings без документированного решения не выявлено.

Принятые/ограниченные решения для 1.0:

1. **In-memory rate limiting**: осознанно используется внутри одного API process/container на одном VPS. Он не является distributed rate limiter и сбрасывается при restart. Это соответствует текущей single-node архитектуре; появление нескольких API replicas потребует пересмотра.
2. **Антивирусное сканирование receipt files отсутствует**: файлы ограничены типом/размером, хранятся вне публичного web root и отдаются как `attachment`; полноценный malware scanning не входит в scope 1.0.
3. **Backup/restore и bucket versioning/replication являются обязательной operational настройкой**, а не кодом приложения. Production запуск без выполнения `deploy/production-operations.md` не считается завершённым.
4. **HTTPS терминируется на Caddy**. Backend проверяет, что production `WEB_ORIGIN` использует `https`, но не управляет публичными сертификатами сам.
