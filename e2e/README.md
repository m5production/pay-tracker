# Browser E2E suite

End-to-end browser acceptance against the production-like local Docker environment:
browser → Caddy → web (static SPA) + api/worker → PostgreSQL, Mailpit, MinIO.

## Prerequisites

1. Build images and start the environment from the repository root:

   ```bash
   docker build -f apps/api/Dockerfile -t pay-tracker-api:e2e .
   docker build -f apps/web/Dockerfile -t pay-tracker-web:e2e .
   cd deploy
   docker compose -f docker-compose.e2e.yml up -d postgres minio mailpit
   docker compose -f docker-compose.e2e.yml --profile migrate run --rm migrate
   docker compose -f docker-compose.e2e.yml --profile setup run --rm bootstrap-admin
   docker compose -f docker-compose.e2e.yml up -d
   ```

   Re-run `bootstrap-admin` is a no-op when an active admin already exists.

2. Start system Chrome/Chromium with remote debugging:

   ```bash
   google-chrome --headless=new --remote-debugging-port=9222 --no-first-run about:blank
   ```

## Running

```bash
node e2e/browser/run.mjs
```

The suite covers the critical Must path end-to-end through the real UI: admin login
behind Caddy, invitation-only registration (token read from Mailpit), collection
creation/publish, participant contribution claim with receipt upload to MinIO,
moderator confirmation, personal statistics, audit views, mobile viewport smoke,
and absence of console errors/page exceptions.

Environment overrides: `E2E_BASE_URL` (default `http://localhost:9080`),
`E2E_MAILPIT_URL` (default `http://localhost:9025`), `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`.

The harness (`e2e/browser/cdp.mjs`) uses the Chrome DevTools Protocol directly and has
no npm dependencies; it is intentionally not part of the pnpm workspace build.

Note: the environment treats `http://localhost` as a trustworthy origin, so the
production `Secure` session cookie works there; use `localhost`, not a custom hostname,
when overriding `E2E_BASE_URL`.
