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
import { login } from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { storeSession } from '../../../entities/session';
import { apiErrorMessage, unwrapApiResult } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/ui';

const loginFormSchema = z.object({
  email: z.email('Введите корректный email').max(320, 'Email слишком длинный'),
  password: z.string().min(1, 'Введите пароль').max(256, 'Пароль слишком длинный'),
});

type LoginFormValues = z.output<typeof loginFormSchema>;

type LoginLocationState = {
  from?: unknown;
};

function redirectPathFromState(state: unknown): string {
  const from = (state as LoginLocationState | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
}

function loginErrorMessage(error: unknown): string {
  return apiErrorMessage(
    error,
    'Не удалось выполнить вход. Проверьте данные и попробуйте ещё раз.',
    {
      unauthenticated: 'Неверный email или пароль.',
      rate_limited: 'Слишком много попыток входа. Попробуйте позже.',
    },
  );
}

export function LoginPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: '', password: '' },
  });
  const loginMutation = useMutation({
    mutationFn: async (values: LoginFormValues) => unwrapApiResult(await login({ body: values })),
    onSuccess: (session) => {
      storeSession(queryClient, session);
      navigate(redirectPathFromState(location.state), { replace: true });
    },
  });

  return (
    <Container size="xs" py="xl">
      <Card withBorder radius="md" padding="xl" mt="xl">
        <Stack>
          <div>
            <Title order={1}>Вход</Title>
            <Text c="dimmed" mt="xs">
              Войдите, чтобы управлять сборами и отметками об оплате.
            </Text>
          </div>

          {loginMutation.isError ? (
            <ErrorAlert message={loginErrorMessage(loginMutation.error)} />
          ) : null}

          <form onSubmit={form.handleSubmit((values) => loginMutation.mutate(values))} noValidate>
            <Stack>
              <TextInput
                label="Email"
                type="email"
                autoComplete="email"
                required
                error={form.formState.errors.email?.message}
                {...form.register('email')}
              />
              <PasswordInput
                label="Пароль"
                autoComplete="current-password"
                required
                error={form.formState.errors.password?.message}
                {...form.register('password')}
              />
              <Button type="submit" loading={loginMutation.isPending} fullWidth>
                Войти
              </Button>
            </Stack>
          </form>

          <Anchor component={Link} to="/reset-password" size="sm">
            Забыли пароль?
          </Anchor>
        </Stack>
      </Card>
    </Container>
  );
}
