# Pay Tracker — Rules for AI Agents

These rules are mandatory for all code in this repository. More specific rules live in subdirectories: read the `AGENTS.md` closest to the code you are changing.

## Sources of truth

- Before changing domain behavior, read `docs/glossary.md` and the relevant file in `docs/requirements/`.
- Use only glossary terms in code, APIs, and the database: `collection`, `member`, `contribution`, `note`, `receipt`. Do not use `payment` instead of `contribution` or `comment` instead of `note`.
- Do not invent new business rules. If requirements are missing, ambiguous, or contradictory, stop and ask the user.
- The OpenAPI contract lives in `packages/contracts`; the frontend must not manually duplicate API types when they can be derived from the contract.

## Accepted architecture

- TypeScript monorepo. Package manager: `pnpm` only; do not use `npm`, `yarn`, or `bun` for dependencies.
- Production runtime: Node.js 26 LTS. Do not migrate the backend to Bun without an explicit user decision.
- Backend: NestJS + Fastify modular monolith. Frontend: React + Vite SPA. Database: PostgreSQL with Prisma.
- Do not introduce microservices, Kubernetes, Kafka/RabbitMQ, Redis, GraphQL, MongoDB, Next.js, or stateless JWT without explicit user approval.
- Background jobs use `pg-boss` and PostgreSQL; email uses a transactional outbox.
- Production receipt file bytes are stored in Yandex Object Storage; do not use local/server filesystem as primary receipt storage. MinIO may be used only as a local development substitute.
- The production database is managed PostgreSQL; do not add PostgreSQL to the production Docker Compose file.

## Monorepo boundaries

- Keep only orchestration and shared tooling in the repository root: workspace scripts, lockfile, shared lint/type configs.
- Backend dependencies and configuration belong in `apps/api`; frontend dependencies and configuration belong in `apps/web`; API contracts belong in `packages/contracts`; deployment configuration belongs in `deploy`.
- Do not install React, NestJS, Prisma, or Vite in the root `package.json`.
- Use pnpm workspace filtering (`pnpm --filter ...`) instead of running scripts from arbitrary directories.
- Pin dependency versions exactly. Do not add package versions released less than 7 days ago unless necessary.

## Non-negotiable domain invariants

- Registration is invitation-only.
- Authorization is enforced only on the server. UI filtering and query parameters are not security mechanisms.
- All business data uses soft delete; physical deletion is allowed only when requirements explicitly permit it.
- The audit log is immutable and is written in the same database transaction as the business change.
- Secrets, passwords, hashes, tokens, and file contents must never appear in the audit log, application logs, or API errors.
- Money is stored exactly as integer minor units (kopecks), never as `float`/`double`.
- `date` values are calendar dates without a timezone; timestamps are UTC.
- Collection statuses: `draft`, `active`, `completed`, `cancelled`.
- Contribution statuses: `pending`, `confirmed`, `rejected`, `revoked`.
- A receipt is visible only to the contribution author, moderators, and admins unless requirements explicitly expand access.

## Commit and branch naming

These rules apply only to new commits and branches; do not rewrite existing history to enforce them.

### Commits

Commit subjects must use this format:

```text
<type>(<scope>): <short summary>
```

Examples:

```text
feat(backend): implement contributions and receipts
fix(frontend): correct contribution date validation
hotfix(backend): fix receipt download authorization
chore(deploy): update production environment template
feat(docs): add backend development plan
chore(docs): update stage completion status
```

Allowed types:

- `feat` — new functionality, a new API, or new significant documentation.
- `fix` — a defect fix during normal development.
- `hotfix` — an urgent production fix.
- `chore` — refactoring, tooling, dependencies, configuration, routine documentation edits, and changes without new user-facing functionality.

Allowed scopes:

- `backend` — `apps/api`.
- `frontend` — `apps/web`.
- `contracts` — `packages/contracts`.
- `deploy` — `deploy` and Docker/deployment configuration.
- `docs` — `docs`.
- `repo` — root tooling, monorepo configuration, CI, and shared scripts.

Commit rules:

- Exactly one scope is required.
- Prefer splitting changes that affect several areas into multiple commits.
- If splitting is impractical, choose the scope of the primary part of the change.
- Write the summary in lowercase imperative mood without a trailing period.
- Type and scope are mandatory.

### Branches

Branch names must use this format:

```text
<type>/<scope>/<slug>
```

Examples:

```text
feat/backend/contributions-receipts
fix/frontend/contribution-date-validation
hotfix/backend/receipt-download-authorization
chore/docs/update-development-plan
```

Branch rules:

- Use the same type and scope vocabulary as commits.
- The branch type reflects the primary purpose of the work.
- Write the slug in lowercase kebab-case.
- The slug briefly describes the intended result, not the work process.
- Do not use spaces, uppercase letters, or underscores.
- Keep the full branch name shorter than 60 characters when practical.

## Workflow

- Always communicate with the user in chat in Russian in this repository. Code identifiers, commit messages, and branch names keep following the rules above.
- After changes, run at least `pnpm lint`. Once applications exist, also run `pnpm typecheck` and relevant tests.
- Biome checks only JS/TS/JSON/CSS. Do not mass-format Markdown/YAML or rewrite documentation unless that is the explicit task.
- When a review identifies a recurring class of problems, fix the underlying shared mechanism or contract rather than patching individual occurrences inconsistently.
- Never perform destructive git/database operations without explicit user confirmation.
