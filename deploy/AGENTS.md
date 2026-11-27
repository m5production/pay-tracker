# Deployment — Architectural Rules

## Target model

- Production is a single VPS with Docker Compose and the Caddy reverse proxy.
- PostgreSQL is an external managed database. Do not add a PostgreSQL service to production `docker-compose.yml`.
- Receipt file bytes are stored in Yandex Object Storage in production. SMTP is an external managed service. MinIO/Mailpit may replace them only in local dev compose.
- The backend API and worker use the same Docker image but different commands/process roles.
- The frontend is a static build served through a separate container/web server behind the reverse proxy.

## Security and configuration

- Secrets are passed only through environment/secret management; never commit real credentials.
- `.env.example` must contain placeholder values, not real passwords/keys.
- HTTPS/TLS terminates at Caddy. The backend must not manage public certificates itself.
- The reverse proxy routes `/` to the frontend and `/api` to the backend API.
- Security headers and upload size limits must be configured deliberately; do not copy production configuration from random examples.

## Operations

- Do not introduce Kubernetes, Redis, Kafka/RabbitMQ, or a service mesh without an explicit user decision.
- Database migrations must run in a controlled way and must not silently run from every replica/container.
- Managed PostgreSQL backup/restore and Yandex Object Storage lifecycle/versioning rules are mandatory parts of the production setup.
- Use immutable image tags/digests for releases; do not deploy an unpredictable floating `latest` tag to production.
