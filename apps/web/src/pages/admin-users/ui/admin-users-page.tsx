import {
  Anchor,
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
import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import {
  type AdminUsersListParams,
  UserRoleBadge,
  UserStatusBadge,
  useAdminUsers,
  userRoleLabels,
  userRoles,
  userStatuses,
  userStatusLabels,
} from '../../../entities/user';
import { apiErrorMessage } from '../../../shared/api';
import { formatLocalTimestamp } from '../../../shared/lib/dates';
import {
  DEFAULT_PAGE_SIZE,
  readEnumParam,
  readPageParam,
  readTextParam,
  withParam,
} from '../../../shared/lib/search-params';
import { AppPagination, ErrorAlert } from '../../../shared/ui';

const ALL = 'all';
const statusOptions = [
  { value: ALL, label: 'Все статусы' },
  ...userStatuses.map((status) => ({ value: status, label: userStatusLabels[status] })),
];
const roleOptions = [
  { value: ALL, label: 'Все роли' },
  ...userRoles.map((role) => ({ value: role, label: userRoleLabels[role] })),
];

function readListParams(searchParams: URLSearchParams): AdminUsersListParams {
  const status = readEnumParam(searchParams, 'status', userStatuses);
  const role = readEnumParam(searchParams, 'role', userRoles);
  const query = readTextParam(searchParams, 'query');

  return {
    page: readPageParam(searchParams),
    pageSize: DEFAULT_PAGE_SIZE,
    ...(status ? { status } : {}),
    ...(role ? { role } : {}),
    ...(query ? { query } : {}),
  };
}

function loadErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось загрузить пользователей. Попробуйте ещё раз.', {
    forbidden: 'Раздел доступен только администраторам.',
    validation_failed: 'Проверьте параметры фильтра.',
  });
}

export function AdminUsersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readListParams(searchParams);
  const [searchText, setSearchText] = useState(params.query ?? '');
  const usersQuery = useAdminUsers(params);

  const updateParam = (name: string, value: string | number | undefined) =>
    setSearchParams(withParam(searchParams, name, value));

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    updateParam('query', searchText.trim() || undefined);
  };

  return (
    <Stack>
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={1}>Пользователи</Title>
          <Text c="dimmed" mt="xs">
            Роли, статусы и учётные записи участников платформы.
          </Text>
        </div>
        <Button component={Link} to="/admin/invitations" variant="light">
          Пригласить пользователя
        </Button>
      </Group>

      <Card withBorder radius="md" padding="lg">
        <Stack>
          <form onSubmit={submitSearch}>
            <Group align="flex-end" wrap="wrap">
              <TextInput
                label="Поиск по имени или e-mail"
                value={searchText}
                maxLength={200}
                onChange={(event) => setSearchText(event.currentTarget.value)}
                style={{ flex: '1 1 16rem' }}
              />
              <Button type="submit" variant="default">
                Найти
              </Button>
            </Group>
          </form>
          <Group wrap="wrap">
            <Select
              label="Статус"
              data={statusOptions}
              value={params.status ?? ALL}
              allowDeselect={false}
              onChange={(value) =>
                updateParam('status', value === ALL ? undefined : (value ?? undefined))
              }
            />
            <Select
              label="Роль"
              data={roleOptions}
              value={params.role ?? ALL}
              allowDeselect={false}
              onChange={(value) =>
                updateParam('role', value === ALL ? undefined : (value ?? undefined))
              }
            />
          </Group>
        </Stack>
      </Card>

      {usersQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем пользователей" />
        </Center>
      ) : usersQuery.isError ? (
        <ErrorAlert message={loadErrorMessage(usersQuery.error)} />
      ) : usersQuery.data.items.length === 0 ? (
        <Text c="dimmed">Пользователи не найдены.</Text>
      ) : (
        <Stack>
          <Table.ScrollContainer minWidth={640}>
            <Table striped highlightOnHover aria-label="Список пользователей">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Имя</Table.Th>
                  <Table.Th>E-mail</Table.Th>
                  <Table.Th>Роль</Table.Th>
                  <Table.Th>Статус</Table.Th>
                  <Table.Th>Создан</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {usersQuery.data.items.map((user) => (
                  <Table.Tr key={user.id}>
                    <Table.Td>
                      <Anchor component={Link} to={`/admin/users/${user.id}`}>
                        {user.displayName}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{user.email}</Table.Td>
                    <Table.Td>
                      <UserRoleBadge role={user.role} />
                    </Table.Td>
                    <Table.Td>
                      <UserStatusBadge status={user.status} />
                    </Table.Td>
                    <Table.Td>{formatLocalTimestamp(user.createdAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <AppPagination
            page={usersQuery.data.page}
            pageSize={usersQuery.data.pageSize}
            totalItems={usersQuery.data.totalItems}
            onChange={(page) => updateParam('page', page)}
          />
        </Stack>
      )}
    </Stack>
  );
}
