import { zodResolver } from '@hookform/resolvers/zod';
import { Anchor, Button, Card, Container, Stack, Text, TextInput, Title } from '@mantine/core';
import { acceptInvitation } from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { storeSession } from '../../../entities/session';
import { apiErrorMessage, unwrapApiResult } from '../../../shared/api';
import { newPasswordSchema, z } from '../../../shared/lib/validation';
import { AppPasswordInput, ErrorAlert } from '../../../shared/ui';

const acceptInvitationSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, 'Введите отображаемое имя')
      .max(100, 'Имя слишком длинное'),
    password: newPasswordSchema,
    repeatPassword: z.string().min(1, 'Повторите пароль'),
  })
  .refine((values) => values.password === values.repeatPassword, {
    path: ['repeatPassword'],
    message: 'Пароли не совпадают',
  });

type AcceptInvitationValues = z.output<typeof acceptInvitationSchema>;

function acceptErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось принять приглашение. Попробуйте ещё раз.', {
    invitation_token_invalid:
      'Приглашение недействительно или истекло. Попросите администратора отправить новое приглашение.',
    conflict: 'Это приглашение уже использовано или отозвано.',
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
  });
}

function AcceptInvitationForm({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<AcceptInvitationValues>({
    resolver: zodResolver(acceptInvitationSchema),
    defaultValues: { displayName: '', password: '', repeatPassword: '' },
  });
  const mutation = useMutation({
    mutationFn: async (values: AcceptInvitationValues) =>
      unwrapApiResult(
        await acceptInvitation({
          body: {
            token,
            displayName: values.displayName,
            password: values.password,
          },
        }),
      ),
    onSuccess: (session) => {
      storeSession(queryClient, session);
      navigate('/', { replace: true });
    },
  });

  return (
    <Stack>
      <div>
        <Title order={1}>Принятие приглашения</Title>
        <Text c="dimmed" mt="xs">
          Укажите имя, которое увидят другие участники, и задайте пароль.
        </Text>
      </div>
      {mutation.isError ? <ErrorAlert message={acceptErrorMessage(mutation.error)} /> : null}
      <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
        <Stack>
          <TextInput
            label="Отображаемое имя"
            autoComplete="name"
            required
            error={form.formState.errors.displayName?.message}
            {...form.register('displayName')}
          />
          <AppPasswordInput
            label="Пароль"
            autoComplete="new-password"
            required
            error={form.formState.errors.password?.message}
            {...form.register('password')}
          />
          <AppPasswordInput
            label="Повторите пароль"
            autoComplete="new-password"
            required
            error={form.formState.errors.repeatPassword?.message}
            {...form.register('repeatPassword')}
          />
          <Button type="submit" loading={mutation.isPending}>
            Создать аккаунт
          </Button>
        </Stack>
      </form>
    </Stack>
  );
}

export function AcceptInvitationPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  return (
    <Container size="xs" py="xl">
      <Card withBorder radius="md" padding="xl" mt="xl">
        {token ? (
          <AcceptInvitationForm token={token} />
        ) : (
          <Stack>
            <ErrorAlert
              title="Некорректная ссылка"
              message="В ссылке отсутствует токен приглашения. Попросите администратора отправить новое приглашение."
            />
            <Anchor component={Link} to="/login">
              Перейти ко входу
            </Anchor>
          </Stack>
        )}
      </Card>
    </Container>
  );
}
