# Deployment — архитектурные правила

## Целевая модель

- Production — один VPS с Docker Compose и reverse proxy Caddy.
- PostgreSQL — внешняя managed БД. Не добавляй PostgreSQL service в production `docker-compose.yml`.
- S3-compatible object storage и SMTP — внешние managed services; локально их можно заменять MinIO/Mailpit только в dev compose.
- Backend API и worker используют один и тот же Docker image, но разные commands/process roles.
- Frontend — static build, раздаётся через отдельный container/web server за reverse proxy.

## Безопасность и конфигурация

- Секреты передаются только через environment/secret management; не коммитить real credentials.
- `.env.example` должен содержать placeholder values, а не реальные пароли/keys.
- HTTPS/TLS завершается на Caddy. Backend не должен сам управлять публичными сертификатами.
- Reverse proxy маршрутизирует `/` во frontend и `/api` в backend API.
- Security headers и upload size limits должны настраиваться осознанно; не копируй production config из случайных examples.

## Эксплуатация

- Не вводи Kubernetes, Redis, Kafka/RabbitMQ или service mesh без явного решения пользователя.
- Database migrations должны запускаться контролируемо и не должны silently выполняться из каждого replica/container.
- Backup/restore managed PostgreSQL и S3 lifecycle — обязательная часть production setup.
- Используй immutable image tags/digests для releases; не деплой непредсказуемый floating `latest` в production.
