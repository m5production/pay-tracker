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
- Export a slice's public API through `index.ts`; do not import another slice's deep internals.
- The FSD structure is checked by Steiger; code style and formatting are checked by Biome.

## API and types

- Use types/client generated from `packages/contracts/openapi.yaml` once the generator exists. Do not duplicate DTOs manually.
- API/code terms must strictly follow the glossary: `contribution`, `note`, `member`, `collection`.
- Query invalidation must be precise and match the page's real data dependencies.
- Do not store auth tokens in localStorage. Authentication is cookie-based; mutation requests must follow the backend CSRF contract.

## Authorization and visibility

- The UI may hide unavailable actions, but this is only UX. Real authorization is always enforced by the backend.
- Do not request or display data that the backend must not return to the user; do not reconstruct hidden members/amounts from indirect data.
- Receipt file access must go only through an authorized backend endpoint.

## Dates and money

- Centralize all date-only boundary handling in `shared/lib/dates`; do not scatter timezone conversion across components.
- A `date` is a calendar date without time; display timestamps in the user's local time unless requirements say otherwise.
- Pass money as integer minor units and format it centrally in `shared/lib/money`; do not use fractional-ruble number arithmetic.
