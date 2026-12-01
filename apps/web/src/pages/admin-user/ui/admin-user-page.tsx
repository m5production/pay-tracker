import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Center,
  Grid,
  Group,
  Loader,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  type AdminUserProfileUpdateRequest,
  deleteAdminUser,
  restoreAdminUser,
  type User,
  type UserRole,
  updateAdminUserProfile,
  updateAdminUserRole,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';

import {
  runWithSessionRecovery,
  sessionQueryKeys,
  useCurrentSession,
} from '../../../entities/session';
import {
  adminUserQueryKeys,
  invalidateAdminUserLists,
  storeAdminUser,
  UserRoleBadge,
  UserStatusBadge,
  useAdminUser,
  userRoleLabels,
  userRoles,
} from '../../../entities/user';
import {
  apiErrorMessage,
  assertApiSuccess,
  isApiProblemError,
  unwrapApiResult,
} from '../../../shared/api';
import { formatLocalTimestamp } from '../../../shared/lib/dates';
import { z } from '../../../shared/lib/validation';
import { ConfirmDialog, ErrorAlert } from '../../../shared/ui';

const CSRF_MESSAGE = 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.';
const LAST_ADMIN_MESSAGE =
  'Нельзя удалить или понизить последнего активного администратора. Сначала назначьте администратором другого пользователя.';

const profileSchema = z.object({
  displayName: z.string().trim().min(1, 'Введите отображаемое имя').max(100, 'Имя слишком длинное'),
  email: z.email('Введите корректный e-mail').max(320, 'E-mail слишком длинный'),
});

type ProfileValues = z.output<typeof profileSchema>;

function mutationErrorMessage(error: unknown, fallback: string): string {
  return apiErrorMessage(error, fallback, {
    csrf_token_invalid: CSRF_MESSAGE,
    forbidden: 'Действие доступно только администраторам.',
    not_found: 'Пользователь не найден или уже изменён. Обновите страницу.',
    last_admin_required: LAST_ADMIN_MESSAGE,
    validation_failed: 'Проверьте введённые данные.',
  });
}

function loadErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось загрузить пользователя. Попробуйте ещё раз.', {
    forbidden: 'Раздел доступен только администраторам.',
    not_found: 'Пользователь не найден.',
    validation_failed: 'Пользователь не найден.',
  });
}

function useApplyUserChange() {
  const queryClient = useQueryClient();
  const sessionQuery = useCurrentSession();

  return async (userId: string, user?: User) => {
    if (user) {
      storeAdminUser(queryClient, user);
    } else {
      await queryClient.invalidateQueries({ queryKey: adminUserQueryKeys.detail(userId) });
    }
    await Promise.all([
      invalidateAdminUserLists(queryClient),
      sessionQuery.data?.user.id === userId
        ? queryClient.invalidateQueries({ queryKey: sessionQueryKeys.current })
        : undefined,
    ]);
  };
}

function changedProfileFields(user: User, values: ProfileValues): AdminUserProfileUpdateRequest {
  return {
    ...(values.displayName !== user.displayName ? { displayName: values.displayName } : {}),
    ...(values.email !== user.email ? { email: values.email } : {}),
  };
}

function ProfileCard({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const applyUserChange = useApplyUserChange();
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    values: { displayName: user.displayName, email: user.email },
  });
  const mutation = useMutation({
    mutationFn: (values: ProfileValues) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(
          await updateAdminUserProfile({
            path: { userId: user.id },
            body: changedProfileFields(user, values),
          }),
        ),
      ),
    onSuccess: async (updatedUser) => {
      form.reset({ displayName: updatedUser.displayName, email: updatedUser.email });
      await applyUserChange(updatedUser.id, updatedUser);
    },
    onError: (error) => {
      if (isApiProblemError(error, 'email_already_used')) {
        form.setError('email', { message: 'Этот e-mail уже используется другим пользователем' });
      }
    },
  });
  const showError = mutation.isError && !isApiProblemError(mutation.error, 'email_already_used');

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack>
        <Title order={2} size="h4">
          Профиль
        </Title>
        {showError ? (
          <ErrorAlert
            message={mutationErrorMessage(mutation.error, 'Не удалось сохранить профиль.')}
          />
        ) : null}
        {mutation.isSuccess && !form.formState.isDirty ? (
          <Alert color="green" title="Сохранено">
            Профиль пользователя обновлён.
          </Alert>
        ) : null}
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <Stack>
            <TextInput
              label="Отображаемое имя"
              required
              error={form.formState.errors.displayName?.message}
              {...form.register('displayName')}
            />
            <TextInput
              label="E-mail"
              type="email"
              required
              error={form.formState.errors.email?.message}
              {...form.register('email')}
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

function RoleCard({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const applyUserChange = useApplyUserChange();
  const [role, setRole] = useState<UserRole>(user.role);
  const mutation = useMutation({
    mutationFn: (nextRole: UserRole) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(
          await updateAdminUserRole({ path: { userId: user.id }, body: { role: nextRole } }),
        ),
      ),
    onSuccess: async (updatedUser) => {
      setRole(updatedUser.role);
      await applyUserChange(updatedUser.id, updatedUser);
    },
  });
  const changed = role !== user.role;

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack>
        <div>
          <Title order={2} size="h4">
            Роль
          </Title>
          <Text c="dimmed" size="sm" mt={4}>
            У пользователя всегда ровно одна роль. Администратор включает права модератора.
          </Text>
        </div>
        {mutation.isError ? (
          <ErrorAlert message={mutationErrorMessage(mutation.error, 'Не удалось изменить роль.')} />
        ) : null}
        {mutation.isSuccess && !changed ? (
          <Alert color="green" title="Роль изменена">
            Назначена роль «{userRoleLabels[user.role]}».
          </Alert>
        ) : null}
        <Select
          label="Роль пользователя"
          data={userRoles.map((value) => ({ value, label: userRoleLabels[value] }))}
          value={role}
          allowDeselect={false}
          onChange={(value) => {
            const nextRole = userRoles.find((candidate) => candidate === value);
            if (nextRole) {
              setRole(nextRole);
              mutation.reset();
            }
          }}
        />
        <Button
          onClick={() => mutation.mutate(role)}
          loading={mutation.isPending}
          disabled={!changed}
        >
          Сохранить роль
        </Button>
      </Stack>
    </Card>
  );
}

function AccessCard({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const applyUserChange = useApplyUserChange();
  const [confirmOpened, setConfirmOpened] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: () =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(await deleteAdminUser({ path: { userId: user.id } })),
      ),
    onSuccess: async () => {
      setConfirmOpened(false);
      await applyUserChange(user.id);
    },
    onError: () => setConfirmOpened(false),
  });
  const restoreMutation = useMutation({
    mutationFn: () =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(await restoreAdminUser({ path: { userId: user.id } })),
      ),
    onSuccess: async (restoredUser) => {
      deleteMutation.reset();
      await applyUserChange(restoredUser.id, restoredUser);
    },
  });
  const isDeleted = user.status === 'deleted';

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack>
        <div>
          <Title order={2} size="h4">
            Доступ
          </Title>
          <Text c="dimmed" size="sm" mt={4}>
            {isDeleted
              ? 'Учётная запись удалена: пользователь не может войти и не добавляется в новые сборы.'
              : 'Удаление мягкое: история пользователя сохраняется, активные сессии завершаются.'}
          </Text>
        </div>
        {deleteMutation.isError ? (
          <ErrorAlert
            message={mutationErrorMessage(deleteMutation.error, 'Не удалось удалить пользователя.')}
          />
        ) : null}
        {restoreMutation.isError ? (
          <ErrorAlert
            message={mutationErrorMessage(
              restoreMutation.error,
              'Не удалось восстановить пользователя.',
            )}
          />
        ) : null}
        {deleteMutation.isSuccess && isDeleted ? (
          <Alert color="green" title="Пользователь удалён">
            Учётная запись помечена как удалённая.
          </Alert>
        ) : null}
        {restoreMutation.isSuccess && !isDeleted ? (
          <Alert color="green" title="Пользователь восстановлен">
            Учётная запись снова доступна.
          </Alert>
        ) : null}
        {isDeleted ? (
          <Button
            variant="light"
            loading={restoreMutation.isPending}
            onClick={() => restoreMutation.mutate()}
          >
            Восстановить пользователя
          </Button>
        ) : (
          <Button
            color="red"
            variant="light"
            onClick={() => {
              restoreMutation.reset();
              setConfirmOpened(true);
            }}
          >
            Удалить пользователя
          </Button>
        )}
      </Stack>
      <ConfirmDialog
        opened={confirmOpened}
        title="Удалить пользователя?"
        confirmLabel="Удалить"
        confirmColor="red"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
        onClose={() => setConfirmOpened(false)}
      >
        {user.displayName} ({user.email}) не сможет войти, все активные сессии будут завершены.
        Пользователя можно будет восстановить.
      </ConfirmDialog>
    </Card>
  );
}

export function AdminUserPage() {
  const { userId = '' } = useParams();
  const userQuery = useAdminUser(userId);

  return (
    <Stack>
      <Anchor component={Link} to="/admin/users" size="sm">
        ← Все пользователи
      </Anchor>
      {userQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем пользователя" />
        </Center>
      ) : userQuery.isError ? (
        <ErrorAlert message={loadErrorMessage(userQuery.error)} />
      ) : (
        <>
          <div>
            <Title order={1}>{userQuery.data.displayName}</Title>
            <Group gap="xs" mt="xs" wrap="wrap">
              <Text c="dimmed">{userQuery.data.email}</Text>
              <UserRoleBadge role={userQuery.data.role} />
              <UserStatusBadge status={userQuery.data.status} />
            </Group>
            <Text c="dimmed" size="sm" mt="xs">
              Создан: {formatLocalTimestamp(userQuery.data.createdAt)}
              {userQuery.data.deletedAt
                ? ` · Удалён: ${formatLocalTimestamp(userQuery.data.deletedAt)}`
                : null}
            </Text>
          </div>
          <Grid key={userQuery.data.id}>
            <Grid.Col span={{ base: 12, md: 6 }}>
              <ProfileCard user={userQuery.data} />
            </Grid.Col>
            <Grid.Col span={{ base: 12, md: 6 }}>
              <Stack>
                <RoleCard user={userQuery.data} />
                <AccessCard user={userQuery.data} />
              </Stack>
            </Grid.Col>
          </Grid>
        </>
      )}
    </Stack>
  );
}
