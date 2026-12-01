# Frontend audit report

Дата аудита: 2026-11-30

## Итог

Критических нарушений архитектуры и проектных конвенций не выявлено. Текущая реализация в целом соответствует принятым правилам:

- React 19 + Vite + TypeScript, Mantine, TanStack Query, React Hook Form + Zod.
- FSD-слои соблюдены, запрещённых импортов не обнаружено.
- API-типы и client берутся из OpenAPI-контракта, ручных DTO нет.
- Auth tokens не хранятся в `localStorage`/`sessionStorage`.
- CSRF передаётся через общий transport.
- Деньги и calendar-date boundaries централизованы.
- Интерфейс в основном русскоязычный и адаптирован под мобильную ширину.

## Проверки

| Проверка | Результат |
|---|---|
| `pnpm lint` | успешно, включая Biome и Steiger |
| `pnpm typecheck` | успешно |
| `pnpm --filter @pay-tracker/web test` | 11 файлов, 27 тестов успешно |
| `pnpm --filter @pay-tracker/web build` | успешно, с warning по размеру bundle |

Production build:

```text
dist/index.html                   0.50 kB │ gzip:   0.34 kB
dist/assets/index-*.css         253.24 kB │ gzip:  36.64 kB
dist/assets/index-*.js          581.99 kB │ gzip: 177.09 kB
```

## Замечания

### 1. Гонка при восстановлении CSRF-токена

При `csrf_token_invalid` запускается асинхронное обновление сессии, но UI сразу сообщает «Сессия обновлена. Повторите действие.».

Связанный код:

- `src/pages/profile/ui/profile-page.tsx`, функции `profileErrorMessage` и `passwordErrorMessage`;
- `src/entities/session/model/session-state.ts`, функция `recoverSessionStateAfterAuthError`.

Фактически обновление запускается через `void fetchCurrentSession()` и никак не отслеживается. Из-за этого:

- пользователь может нажать повтор до завершения refresh и снова отправить старый CSRF;
- если refresh упал с network/5xx, ошибка молча проглатывается;
- этот запрос выполняется вне TanStack Query, поэтому ошибка не проходит через централизованный `logApiError`.

Рекомендация: либо делать controlled retry на уровне transport/mutation wrapper, либо явно моделировать состояние `refreshing session` и показывать «Сессия обновлена» только после успешного refresh.

### 2. Часть сообщений валидации будет на английском

Некоторые ограничения `.max()` не имеют русских сообщений, например в:

- `src/pages/reset-password/ui/reset-password-page.tsx`;
- `src/pages/accept-invitation/ui/accept-invitation-page.tsx`;
- `src/pages/profile/ui/profile-page.tsx`.

Zod по умолчанию возвращает английские сообщения вида:

```text
Too big: expected string to have <=256 characters
```

Это формально нарушает требование русскоязычного интерфейса.

Рекомендация: один раз настроить русскую локаль Zod:

```ts
z.config(z.locales.ru());
```

либо централизовать password validation с русскими сообщениями.

### 3. Frontend зависит от точного текста `problem.detail`

Для expired invitation/reset tokens frontend сравнивает точные английские строки `detail`:

- `Invalid or expired invitation token`;
- `Invalid or expired password reset token`.

Связанный код:

- `src/pages/accept-invitation/ui/accept-invitation-page.tsx`;
- `src/pages/reset-password/ui/reset-password-page.tsx`.

При этом контракт декларирует машиночитаемым только `code`; `detail` является человекочитаемым полем без стабильного контракта на точный текст.

Рекомендация: добавить отдельные machine-readable коды, например `invitation_token_invalid` и `password_reset_token_invalid`, или другое стабильное поле в контракте.

### 4. `unwrapApiResult` некорректно моделирует успешные `204 void`

`unwrapApiResult` считает отсутствие `data` ошибкой. При этом несколько успешных операций контракта intentionally возвращают `204` без тела:

- logout;
- confirm password reset;
- change password.

Связанный код: `src/shared/api/errors.ts`.

Текущий generated client подставляет пустое значение, поэтому сейчас всё работает, но это зависимость от implementation detail генератора, а не от семантики контракта.

Рекомендация: разделить helpers:

- `unwrapApiResult` — для endpoints с обязательным response body;
- `assertApiSuccess` — для `void` endpoints.

### 5. Accessibility password visibility toggle

Все парольные поля используют стандартный Mantine `PasswordInput`. У Mantine по умолчанию:

- visibility toggle имеет английский `aria-label="Toggle password visibility"`;
- кнопка не участвует в keyboard tab order.

Для проекта с русскоязычным интерфейсом и нормальной keyboard accessibility лучше сделать shared wrapper над `PasswordInput` с русским aria-label и `visibilityToggleFocusable`.

### 6. Bundle уже превышает warning threshold

Production build успешен, но Vite предупреждает о chunk больше 500 kB:

```text
index JS 581.99 kB │ gzip: 177.09 kB
CSS 253.24 kB │ gzip: 36.64 kB
```

Для текущего маленького auth scope это не блокер, но с учётом мобильного NFR и будущих collection/contribution экранов стоит заранее планировать route-level lazy loading и контроль bundle budget.

### 7. Мелкие UX/гигиенические замечания

- На 404 используется обычный `href="/"`, из-за чего происходит полная перезагрузка SPA вместо client-side navigation.
- Success alerts в профиле не сбрасываются при последующем редактировании формы, поэтому старое «Сохранено» может висеть рядом с уже изменённым, но несохранённым значением.
- `@mantine/hooks` объявлен прямой dependency, но напрямую в `src` не используется.
- В test helper есть бессмысленный одинаковый ternary для `Content-Type` в `src/shared/test/session.ts`.

## Рекомендуемый порядок исправления

1. Исправить CSRF recovery/retry — это единственное замечание с реальным пользовательским race condition.
2. Включить русскую локаль Zod.
3. Убрать зависимость от точного `detail` через изменение контракта.
4. Разделить unwrap helpers для data/void endpoints.
5. Добавить shared localized accessible `PasswordInput`.
6. Перед началом больших UI-подэтапов определить bundle budget и стратегию code splitting.
