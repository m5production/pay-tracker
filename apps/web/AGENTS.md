# Frontend Web — архитектурные правила

## Стек

- React 19 + Vite SPA, TypeScript. Не использовать Next.js без явного решения пользователя.
- UI library — Mantine; server state — TanStack Query; forms — React Hook Form + Zod.
- Не добавляй Redux/MobX/Zustand для server state. Локальное UI state держи в React state.
- Интерфейс на русском, но identifiers в коде — английские термины из `docs/glossary.md`.

## Feature-Sliced Design

Используй прагматичный FSD 2.x pages-first:

```text
app → pages → widgets → features → entities → shared
```

- Не используй deprecated layer `processes`.
- Разрешены imports только вниз по слоям. `shared` не знает о business entities.
- Запрещены horizontal imports между sibling slices. Общий код опускай в `entities` или `shared`.
- Код, нужный одной странице, сначала держи внутри `pages/<page>`; не выноси в `widgets/features` преждевременно.
- Feature — законченное пользовательское действие: trigger, modal/form, mutation, validation, errors, query invalidation.
- Не создавай slice ради одного маленького файла без необходимости.
- Публичный API slice экспортируй через `index.ts`; не импортируй deep internals чужого slice.
- FSD-структура проверяется Steiger; код и форматирование — Biome.

## API и типы

- Используй типы/client, сгенерированные из `packages/contracts/openapi.yaml`, когда генератор появится. Не дублируй DTO вручную.
- Термины API/кода строго из glossary: `contribution`, `note`, `member`, `collection`.
- Query invalidation должен быть точечным и соответствовать реальным dependencies страницы.
- Не храни auth token в localStorage. Аутентификация cookie-based; mutation requests должны учитывать CSRF contract backend.

## Авторизация и видимость

- UI может скрывать недоступные действия, но это только UX. Истинная авторизация всегда на backend.
- Не запрашивай и не показывай данные, которые backend не должен возвращать пользователю; не пытайся реконструировать hidden members/amounts из косвенных данных.
- Receipt file access — только через authorized backend endpoint.

## Даты и деньги

- Все date-only boundaries централизуй в `shared/lib/dates`; не размазывай timezone conversion по компонентам.
- `date` — календарная дата без времени; timestamps показывай в локальном времени пользователя, если требования не говорят иное.
- Деньги передавай как integer minor units и форматируй централизованно в `shared/lib/money`; не используй number arithmetic с дробными рублями.
