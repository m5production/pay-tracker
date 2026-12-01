import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, Card, Grid, Stack, Text, TextInput, Title } from '@mantine/core';
import {
  changePassword,
  type SessionResponse,
  type User,
  updateMyProfile,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import {
  fetchCurrentSession,
  runWithSessionRecovery,
  sessionQueryKeys,
  storeSession,
  useCurrentSession,
} from '../../../entities/session';
import { apiErrorMessage, assertApiSuccess, unwrapApiResult } from '../../../shared/api';
import { newPasswordSchema, requiredPasswordSchema, z } from '../../../shared/lib/validation';
import { AppPasswordInput, ErrorAlert } from '../../../shared/ui';

const profileSchema = z.object({
  displayName: z.string().trim().min(1, 'Введите отображаемое имя').max(100, 'Имя слишком длинное'),
});
const passwordSchema = z
  .object({
    currentPassword: requiredPasswordSchema('Введите текущий пароль'),
    newPassword: newPasswordSchema,
    repeatPassword: z.string().min(1, 'Повторите новый пароль'),
  })
  .refine((values) => values.newPassword === values.repeatPassword, {
    path: ['repeatPassword'],
    message: 'Пароли не совпадают',
  });

type ProfileValues = z.output<typeof profileSchema>;
type PasswordValues = z.output<typeof passwordSchema>;

function profileErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось сохранить профиль. Попробуйте ещё раз.', {
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    rate_limited: 'Слишком много запросов. Попробуйте позже.',
  });
}

function passwordErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось изменить пароль. Попробуйте ещё раз.', {
    unauthenticated: 'Текущий пароль указан неверно.',
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
  });
}

function updateCachedUser(queryClient: ReturnType<typeof useQueryClient>, user: User): void {
  queryClient.setQueryData<SessionResponse>(sessionQueryKeys.current, (current) =>
    current ? { ...current, user } : current,
  );
}

function ProfileForm({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    values: { displayName: user.displayName },
  });
  const mutation = useMutation({
    mutationFn: (values: ProfileValues) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(await updateMyProfile({ body: values })),
      ),
    onSuccess: (updatedUser) => {
      updateCachedUser(queryClient, updatedUser);
      form.reset({ displayName: updatedUser.displayName });
    },
  });

  return (
    <Card withBorder radius="md" padding="xl">
      <Stack>
        <div>
          <Title order={2} size="h3">
            Профиль
          </Title>
          <Text c="dimmed" size="sm" mt={4}>
            Email: {user.email}
          </Text>
        </div>
        {mutation.isError ? <ErrorAlert message={profileErrorMessage(mutation.error)} /> : null}
        {mutation.isSuccess && !form.formState.isDirty ? (
          <Alert color="green" title="Сохранено">
            Отображаемое имя обновлено.
          </Alert>
        ) : null}
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <Stack>
            <TextInput
              label="Отображаемое имя"
              autoComplete="name"
              required
              error={form.formState.errors.displayName?.message}
              {...form.register('displayName')}
            />
            <Button type="submit" loading={mutation.isPending} disabled={!form.formState.isDirty}>
              Сохранить профиль
            </Button>
          </Stack>
        </form>
      </Stack>
    </Card>
  );
}

function ChangePasswordForm() {
  const queryClient = useQueryClient();
  const form = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', repeatPassword: '' },
  });
  const mutation = useMutation({
    mutationFn: async (values: PasswordValues) => {
      await runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(
          await changePassword({
            body: { currentPassword: values.currentPassword, newPassword: values.newPassword },
          }),
        ),
      );
      return fetchCurrentSession();
    },
    onSuccess: (session) => {
      storeSession(queryClient, session);
      form.reset();
    },
  });

  return (
    <Card withBorder radius="md" padding="xl">
      <Stack>
        <div>
          <Title order={2} size="h3">
            Смена пароля
          </Title>
          <Text c="dimmed" size="sm" mt={4}>
            После смены пароля другие сессии будут завершены.
          </Text>
        </div>
        {mutation.isError ? <ErrorAlert message={passwordErrorMessage(mutation.error)} /> : null}
        {mutation.isSuccess && !form.formState.isDirty ? (
          <Alert color="green" title="Пароль изменён">
            Текущая сессия сохранена, остальные сессии завершены.
          </Alert>
        ) : null}
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <Stack>
            <AppPasswordInput
              label="Текущий пароль"
              autoComplete="current-password"
              required
              error={form.formState.errors.currentPassword?.message}
              {...form.register('currentPassword')}
            />
            <AppPasswordInput
              label="Новый пароль"
              autoComplete="new-password"
              required
              error={form.formState.errors.newPassword?.message}
              {...form.register('newPassword')}
            />
            <AppPasswordInput
              label="Повторите новый пароль"
              autoComplete="new-password"
              required
              error={form.formState.errors.repeatPassword?.message}
              {...form.register('repeatPassword')}
            />
            <Button type="submit" loading={mutation.isPending}>
              Изменить пароль
            </Button>
          </Stack>
        </form>
      </Stack>
    </Card>
  );
}

export function ProfilePage() {
  const sessionQuery = useCurrentSession();

  if (!sessionQuery.data) {
    return null;
  }

  return (
    <Stack>
      <div>
        <Title order={1}>Личный профиль</Title>
        <Text c="dimmed" mt="xs">
          Управляйте отображаемым именем и паролем аккаунта.
        </Text>
      </div>
      <Grid>
        <Grid.Col span={{ base: 12, md: 6 }}>
          <ProfileForm user={sessionQuery.data.user} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 6 }}>
          <ChangePasswordForm />
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
