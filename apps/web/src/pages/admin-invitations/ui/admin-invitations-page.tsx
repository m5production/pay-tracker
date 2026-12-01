import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  createAdminInvitation,
  type Invitation,
  type InvitationStatus,
  type ListAdminInvitationsData,
  listAdminInvitations,
  resendAdminInvitation,
  revokeAdminInvitation,
} from '@pay-tracker/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';

import { runWithSessionRecovery } from '../../../entities/session';
import { invalidateAdminUserLists } from '../../../entities/user';
import { apiErrorMessage, isApiProblemError, unwrapApiResult } from '../../../shared/api';
import { formatLocalTimestamp } from '../../../shared/lib/dates';
import {
  DEFAULT_PAGE_SIZE,
  readEnumParam,
  readPageParam,
  withParam,
} from '../../../shared/lib/search-params';
import { z } from '../../../shared/lib/validation';
import { AppPagination, ConfirmDialog, ErrorAlert } from '../../../shared/ui';

type InvitationsListParams = NonNullable<ListAdminInvitationsData['query']>;
type InvitationAction = 'resend' | 'revoke';

const invitationQueryKeys = {
  lists: () => ['admin', 'invitations', 'list'] as const,
  list: (params: InvitationsListParams) => [...invitationQueryKeys.lists(), params] as const,
};

const invitationStatusLabels: Record<InvitationStatus, string> = {
  active: 'Ожидает принятия',
  used: 'Принято',
  revoked: 'Отозвано',
  expired: 'Истекло',
};
const invitationStatusColors: Record<InvitationStatus, string> = {
  active: 'blue',
  used: 'green',
  revoked: 'gray',
  expired: 'orange',
};
const invitationStatuses = Object.keys(invitationStatusLabels) as InvitationStatus[];
const ALL = 'all';
const statusOptions = [
  { value: ALL, label: 'Все приглашения' },
  ...invitationStatuses.map((status) => ({ value: status, label: invitationStatusLabels[status] })),
];

const CSRF_MESSAGE = 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.';
const EMAIL_USED_MESSAGE = 'Пользователь с таким e-mail уже зарегистрирован или удалён';

const invitationSchema = z.object({
  email: z.email('Введите корректный e-mail').max(320, 'E-mail слишком длинный'),
  displayName: z.string().trim().max(100, 'Имя слишком длинное'),
});

type InvitationValues = z.output<typeof invitationSchema>;

function readListParams(searchParams: URLSearchParams): InvitationsListParams {
  const status = readEnumParam(searchParams, 'status', invitationStatuses);
  return {
    page: readPageParam(searchParams),
    pageSize: DEFAULT_PAGE_SIZE,
    ...(status ? { status } : {}),
  };
}

function loadErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось загрузить приглашения. Попробуйте ещё раз.', {
    forbidden: 'Раздел доступен только администраторам.',
    validation_failed: 'Проверьте параметры фильтра.',
  });
}

function createErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось отправить приглашение. Попробуйте ещё раз.', {
    csrf_token_invalid: CSRF_MESSAGE,
    forbidden: 'Действие доступно только администраторам.',
    rate_limited: 'Слишком много приглашений. Попробуйте позже.',
    validation_failed: 'Проверьте введённые данные.',
  });
}

function actionErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось выполнить действие. Попробуйте ещё раз.', {
    csrf_token_invalid: CSRF_MESSAGE,
    forbidden: 'Действие доступно только администраторам.',
    not_found: 'Приглашение не найдено. Список обновлён.',
    conflict: 'Приглашение уже неактивно. Список обновлён.',
    rate_limited: 'Слишком много повторных отправок. Попробуйте позже.',
  });
}

function CreateInvitationCard() {
  const queryClient = useQueryClient();
  const form = useForm<InvitationValues>({
    resolver: zodResolver(invitationSchema),
    defaultValues: { email: '', displayName: '' },
  });
  const mutation = useMutation({
    mutationFn: (values: InvitationValues) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(
          await createAdminInvitation({
            body: {
              email: values.email,
              ...(values.displayName ? { displayName: values.displayName } : {}),
            },
          }),
        ),
      ),
    onSuccess: async () => {
      form.reset();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: invitationQueryKeys.lists() }),
        invalidateAdminUserLists(queryClient),
      ]);
    },
    onError: (error) => {
      if (isApiProblemError(error, 'email_already_used')) {
        form.setError('email', { message: EMAIL_USED_MESSAGE });
      }
    },
  });
  const showError = mutation.isError && !isApiProblemError(mutation.error, 'email_already_used');

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack>
        <div>
          <Title order={2} size="h4">
            Новое приглашение
          </Title>
          <Text c="dimmed" size="sm" mt={4}>
            Ссылка действует 7 дней. Новое приглашение на тот же e-mail отзывает предыдущие
            неиспользованные.
          </Text>
        </div>
        {showError ? <ErrorAlert message={createErrorMessage(mutation.error)} /> : null}
        {mutation.isSuccess && !form.formState.isDirty ? (
          <Alert color="green" title="Приглашение отправлено">
            Письмо со ссылкой отправлено на {mutation.data.email}.
          </Alert>
        ) : null}
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <Group align="flex-start" wrap="wrap">
            <TextInput
              label="E-mail"
              type="email"
              required
              autoComplete="off"
              error={form.formState.errors.email?.message}
              style={{ flex: '1 1 16rem' }}
              {...form.register('email')}
            />
            <TextInput
              label="Отображаемое имя"
              description="Необязательно"
              error={form.formState.errors.displayName?.message}
              style={{ flex: '1 1 16rem' }}
              {...form.register('displayName')}
            />
          </Group>
          <Button type="submit" mt="md" loading={mutation.isPending}>
            Отправить приглашение
          </Button>
        </form>
      </Stack>
    </Card>
  );
}

function InvitationsList() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readListParams(searchParams);
  const [pendingAction, setPendingAction] = useState<{
    action: InvitationAction;
    invitation: Invitation;
  } | null>(null);
  const invitationsQuery = useQuery({
    queryKey: invitationQueryKeys.list(params),
    queryFn: async () => unwrapApiResult(await listAdminInvitations({ query: params })),
    placeholderData: (previous) => previous,
  });
  const actionMutation = useMutation({
    mutationFn: ({ action, invitation }: { action: InvitationAction; invitation: Invitation }) =>
      runWithSessionRecovery(queryClient, async () => {
        const options = { path: { invitationId: invitation.id } };
        return unwrapApiResult(
          action === 'resend'
            ? await resendAdminInvitation(options)
            : await revokeAdminInvitation(options),
        );
      }),
    onSettled: async () => {
      setPendingAction(null);
      await queryClient.invalidateQueries({ queryKey: invitationQueryKeys.lists() });
    },
  });

  const updateParam = (name: string, value: string | number | undefined) =>
    setSearchParams(withParam(searchParams, name, value));

  return (
    <Stack>
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Title order={2} size="h4">
          Приглашения
        </Title>
        <Select
          label="Статус"
          data={statusOptions}
          value={params.status ?? ALL}
          allowDeselect={false}
          onChange={(value) =>
            updateParam('status', value === ALL ? undefined : (value ?? undefined))
          }
        />
      </Group>
      {actionMutation.isError ? (
        <ErrorAlert message={actionErrorMessage(actionMutation.error)} />
      ) : null}
      {actionMutation.isSuccess ? (
        <Alert color="green" title="Готово">
          {actionMutation.variables.action === 'resend'
            ? `Приглашение для ${actionMutation.data.email} отправлено повторно. Предыдущая ссылка больше не действует.`
            : `Приглашение для ${actionMutation.data.email} отозвано.`}
        </Alert>
      ) : null}
      {invitationsQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем приглашения" />
        </Center>
      ) : invitationsQuery.isError ? (
        <ErrorAlert message={loadErrorMessage(invitationsQuery.error)} />
      ) : invitationsQuery.data.items.length === 0 ? (
        <Text c="dimmed">Приглашения не найдены.</Text>
      ) : (
        <Stack>
          <Table.ScrollContainer minWidth={760}>
            <Table striped aria-label="Список приглашений">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>E-mail</Table.Th>
                  <Table.Th>Имя</Table.Th>
                  <Table.Th>Статус</Table.Th>
                  <Table.Th>Отправлено</Table.Th>
                  <Table.Th>Действует до</Table.Th>
                  <Table.Th>Действия</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {invitationsQuery.data.items.map((invitation) => (
                  <Table.Tr key={invitation.id}>
                    <Table.Td>{invitation.email}</Table.Td>
                    <Table.Td>{invitation.displayName ?? '—'}</Table.Td>
                    <Table.Td>
                      <Badge color={invitationStatusColors[invitation.status]} variant="light">
                        {invitationStatusLabels[invitation.status]}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {invitation.lastSentAt ? formatLocalTimestamp(invitation.lastSentAt) : '—'}
                    </Table.Td>
                    <Table.Td>{formatLocalTimestamp(invitation.expiresAt)}</Table.Td>
                    <Table.Td>
                      {invitation.status === 'active' ? (
                        <Group gap="xs" wrap="nowrap">
                          <Button
                            size="xs"
                            variant="light"
                            aria-label={`Отправить повторно приглашение для ${invitation.email}`}
                            onClick={() => setPendingAction({ action: 'resend', invitation })}
                          >
                            Отправить повторно
                          </Button>
                          <Button
                            size="xs"
                            variant="light"
                            color="red"
                            aria-label={`Отозвать приглашение для ${invitation.email}`}
                            onClick={() => setPendingAction({ action: 'revoke', invitation })}
                          >
                            Отозвать
                          </Button>
                        </Group>
                      ) : (
                        '—'
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <AppPagination
            page={invitationsQuery.data.page}
            pageSize={invitationsQuery.data.pageSize}
            totalItems={invitationsQuery.data.totalItems}
            onChange={(page) => updateParam('page', page)}
          />
        </Stack>
      )}
      <ConfirmDialog
        opened={pendingAction !== null}
        title={pendingAction?.action === 'revoke' ? 'Отозвать приглашение?' : 'Отправить повторно?'}
        confirmLabel={pendingAction?.action === 'revoke' ? 'Отозвать' : 'Отправить'}
        confirmColor={pendingAction?.action === 'revoke' ? 'red' : 'blue'}
        loading={actionMutation.isPending}
        onConfirm={() => {
          if (pendingAction) {
            actionMutation.mutate(pendingAction);
          }
        }}
        onClose={() => setPendingAction(null)}
      >
        {pendingAction?.action === 'revoke'
          ? `Ссылка для ${pendingAction.invitation.email} перестанет действовать.`
          : `На ${pendingAction?.invitation.email ?? ''} будет отправлена новая ссылка, предыдущая перестанет действовать.`}
      </ConfirmDialog>
    </Stack>
  );
}

export function AdminInvitationsPage() {
  return (
    <Stack>
      <div>
        <Title order={1}>Приглашения</Title>
        <Text c="dimmed" mt="xs">
          Регистрация на платформе возможна только по приглашению администратора.
        </Text>
      </div>
      <CreateInvitationCard />
      <InvitationsList />
    </Stack>
  );
}
