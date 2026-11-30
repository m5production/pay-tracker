import { zodResolver } from '@hookform/resolvers/zod';
import {
  Anchor,
  Button,
  Card,
  Container,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { confirmPasswordReset, requestPasswordReset } from '@pay-tracker/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { apiErrorMessage, isApiProblemError, unwrapApiResult } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/ui';

const requestSchema = z.object({
  email: z.email('Введите корректный email').max(320, 'Email слишком длинный'),
});
const confirmSchema = z
  .object({
    newPassword: z.string().min(8, 'Пароль должен содержать минимум 8 символов').max(256),
    repeatPassword: z.string().min(1, 'Повторите пароль'),
  })
  .refine((values) => values.newPassword === values.repeatPassword, {
    path: ['repeatPassword'],
    message: 'Пароли не совпадают',
  });

type RequestValues = z.output<typeof requestSchema>;
type ConfirmValues = z.output<typeof confirmSchema>;

function resetErrorMessage(error: unknown): string {
  if (
    isApiProblemError(error, 'validation_failed') &&
    error.problem?.detail === 'Invalid or expired password reset token'
  ) {
    return 'Ссылка для сброса пароля недействительна или истекла. Запросите новую ссылку.';
  }

  return apiErrorMessage(error, 'Не удалось выполнить операцию. Попробуйте ещё раз.', {
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
  });
}

function RequestResetForm() {
  const [submitted, setSubmitted] = useState(false);
  const form = useForm<RequestValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { email: '' },
  });
  const mutation = useMutation({
    mutationFn: async (values: RequestValues) =>
      unwrapApiResult(await requestPasswordReset({ body: values })),
    onSuccess: () => setSubmitted(true),
  });

  if (submitted) {
    return (
      <Stack>
        <Title order={1}>Проверьте почту</Title>
        <Text>
          Если аккаунт с таким email существует, мы отправили ссылку для сброса пароля. Ссылка
          действует 1 час.
        </Text>
        <Anchor component={Link} to="/login">
          Вернуться ко входу
        </Anchor>
      </Stack>
    );
  }

  return (
    <Stack>
      <div>
        <Title order={1}>Сброс пароля</Title>
        <Text c="dimmed" mt="xs">
          Мы отправим одноразовую ссылку на указанный email.
        </Text>
      </div>
      {mutation.isError ? <ErrorAlert message={resetErrorMessage(mutation.error)} /> : null}
      <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
        <Stack>
          <TextInput
            label="Email"
            type="email"
            autoComplete="email"
            required
            error={form.formState.errors.email?.message}
            {...form.register('email')}
          />
          <Button type="submit" loading={mutation.isPending}>
            Отправить ссылку
          </Button>
        </Stack>
      </form>
      <Anchor component={Link} to="/login" size="sm">
        Вернуться ко входу
      </Anchor>
    </Stack>
  );
}

function ConfirmResetForm({ token }: { token: string }) {
  const [submitted, setSubmitted] = useState(false);
  const form = useForm<ConfirmValues>({
    resolver: zodResolver(confirmSchema),
    defaultValues: { newPassword: '', repeatPassword: '' },
  });
  const mutation = useMutation({
    mutationFn: async (values: ConfirmValues) =>
      unwrapApiResult(
        await confirmPasswordReset({ body: { token, newPassword: values.newPassword } }),
      ),
    onSuccess: () => setSubmitted(true),
  });

  if (submitted) {
    return (
      <Stack>
        <Title order={1}>Пароль изменён</Title>
        <Text>Все предыдущие сессии завершены. Войдите с новым паролем.</Text>
        <Button component={Link} to="/login">
          Перейти ко входу
        </Button>
      </Stack>
    );
  }

  return (
    <Stack>
      <div>
        <Title order={1}>Новый пароль</Title>
        <Text c="dimmed" mt="xs">
          Придумайте пароль минимум из 8 символов.
        </Text>
      </div>
      {mutation.isError ? <ErrorAlert message={resetErrorMessage(mutation.error)} /> : null}
      <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
        <Stack>
          <PasswordInput
            label="Новый пароль"
            autoComplete="new-password"
            required
            error={form.formState.errors.newPassword?.message}
            {...form.register('newPassword')}
          />
          <PasswordInput
            label="Повторите пароль"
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
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  return (
    <Container size="xs" py="xl">
      <Card withBorder radius="md" padding="xl" mt="xl">
        {token ? <ConfirmResetForm token={token} /> : <RequestResetForm />}
      </Card>
    </Container>
  );
}
