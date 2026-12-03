# Frontend Web — Architectural Rules

## Stack

- React 19 + Vite SPA, TypeScript. Do not use Next.js without an explicit user decision.
- UI library: Mantine; server state: TanStack Query; forms: React Hook Form + Zod.
- Do not add Redux/MobX/Zustand for server state. Keep local UI state in React state.
- The interface is in Russian, but code identifiers use English terms from `docs/glossary.md`.

## Feature-Sliced Design

Use pragmatic FSD 2.x pages-first:

```text
app → pages → widgets → features → entities → shared
```

- Do not use the deprecated `processes` layer.
- Imports are allowed only downward through the layers. `shared` must not know about business entities.
- Horizontal imports between sibling slices are forbidden. Move shared code down to `entities` or `shared`.
- Keep code needed by only one page inside `pages/<page>` initially; do not move it to `widgets/features` prematurely.
- A feature is a complete user action: trigger, modal/form, mutation, validation, errors, and query invalidation.
- Do not create a slice for a single small file without a real need.
- The FSD structure is checked by Steiger; code style and formatting are checked by Biome.

### Import paths and slice boundaries

- Relative imports (`./`, `../`) are allowed only inside the same slice. Treat the slice-less `app` layer as one composition-root module. In `shared`, which is organized by technical modules rather than business slices, relative imports are allowed only inside the same module (for example `shared/api`, `shared/ui`, or `shared/lib/dates`).
- Everything used outside a slice/module must be explicitly re-exported through its root `index.ts`; do not import deep internals from outside the slice/module.
- Imports crossing a slice/module or layer boundary must use aliases instead of parent-relative chains: use `@/entities/session` rather than `../../../entities/session`.
- Standard layer aliases mirror directories under `src`: `@/app`, `@/pages`, `@/widgets`, `@/features`, `@/entities`, `@/shared`. Keep them consistent across TypeScript, Vite, and test configuration.
- An alias does not make a deep import public: import the public API root (`@/entities/session`, `@/shared/lib/dates`), not internal files such as `@/entities/session/model/current-session`.

## API and types

- Use types/client generated from `packages/contracts/openapi.yaml` once the generator exists. Do not duplicate DTOs manually.
- API/code terms must strictly follow the glossary: `contribution`, `note`, `member`, `collection`.
- Query invalidation must be precise and match the page's real data dependencies.
- Do not store auth tokens in localStorage. Authentication is cookie-based; mutation requests must follow the backend CSRF contract.
- Do not use fire-and-forget session or CSRF recovery. CSRF/session refresh must be tracked explicitly: the UI must not claim that the session was refreshed before the refresh successfully completes, and refresh failures must be surfaced or logged through the centralized API error logging path.
- Frontend error handling must rely only on machine-readable Problem Details fields such as `code` or explicitly documented structured fields. Do not branch on exact human-readable `detail` text. If the contract does not provide a sufficiently specific machine-readable error, stop and update the contract first.
- Distinguish API operations with a response body from `void` operations. Do not require response data for successful `204`/`void` endpoints; use a separate success assertion helper for them.
- Prefer transport-level or mutation-wrapper CSRF retry/recovery over duplicating recovery logic in individual forms. Recovery must preserve user input and must not silently retry non-idempotent operations unless the API contract explicitly guarantees safe retry semantics.

## Authorization and visibility

- The UI may hide unavailable actions, but this is only UX. Real authorization is always enforced by the backend.
- Do not request or display data that the backend must not return to the user; do not reconstruct hidden members/amounts from indirect data.
- Receipt file access must go only through an authorized backend endpoint.
- Session expiration, CSRF recovery, and authentication redirects are part of the user-facing auth flow and must have deterministic UI states. Do not leave the user on an ambiguous blank screen while authentication state is being recovered.

## Forms and validation

- All user-facing validation messages must be in Russian. Either configure the Russian Zod locale centrally or provide explicit Russian messages for every validation constraint.
- Shared validation rules such as password length constraints must be centralized when used by more than one form; do not copy-paste semantically identical validation logic across pages.
- Backend field validation errors defined in the API contract should be mapped to form fields when the frontend can reliably do so. Do not show raw backend messages if they are not part of the stable machine-readable contract.

## Accessibility and localization

- Interactive controls must be keyboard accessible unless there is an explicit accessibility decision documented otherwise.
- Aria labels, visually hidden text, validation messages, loading labels, and other assistive text must be in Russian.
- Use shared wrappers for repeated controls that require project-specific accessibility or localization behavior, such as password inputs.

## SPA navigation and UX state

- Inside the SPA, use router navigation primitives instead of plain `href` links where client-side navigation is possible.
- Mutation success state must not contradict current form state. Reset or replace stale success indicators when the user starts editing the form again.
- Every asynchronous user action must have explicit loading, success, and failure states where the user needs feedback.

## Performance

- Treat production bundle size as a frontend quality gate. Before adding large feature areas, define route-level code splitting or a bundle budget appropriate for mobile users.
- Do not import large UI modules or routes eagerly when they are not needed for the initial route.

## Test quality

- Regression tests must cover CSRF rejection/recovery timing, expired sessions, successful `void` API operations, Russian validation output, and preservation of user input after recoverable auth errors.
- Test helpers must not contain dead branches, meaningless assertions, or unconditional fallbacks that make tests pass without exercising the real behavior.

## Dates and money

- Centralize all date-only boundary handling in `shared/lib/dates`; do not scatter timezone conversion across components.
- A `date` is a calendar date without time; display timestamps in the user's local time unless requirements say otherwise.
- Pass money as integer minor units and format it centrally in `shared/lib/money`; do not use fractional-ruble number arithmetic.
