import {
  Anchor,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { Link, useSearchParams } from 'react-router-dom';

import {
  CollectionStatusBadge,
  type CollectionsListParams,
  collectionStatuses,
  collectionStatusLabels,
  collectionTypeLabels,
  useCollections,
} from '../../../entities/collection';
import { useCurrentSession } from '../../../entities/session';
import { apiErrorMessage } from '../../../shared/api';
import { formatAcceptanceWindowHint, formatCalendarDate } from '../../../shared/lib/dates';
import {
  DEFAULT_PAGE_SIZE,
  readEnumParam,
  readPageParam,
  withParam,
} from '../../../shared/lib/search-params';
import { AppPagination, ErrorAlert } from '../../../shared/ui';

const ALL = 'all';
const statusOptions = [
  { value: ALL, label: 'Все статусы' },
  ...collectionStatuses.map((status) => ({ value: status, label: collectionStatusLabels[status] })),
];

function readListParams(searchParams: URLSearchParams): CollectionsListParams {
  const status = readEnumParam(searchParams, 'status', collectionStatuses);
  return {
    page: readPageParam(searchParams),
    pageSize: DEFAULT_PAGE_SIZE,
    ...(status ? { status } : {}),
  };
}

export function CollectionsListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readListParams(searchParams);
  const collectionsQuery = useCollections(params);
  const sessionQuery = useCurrentSession();
  const role = sessionQuery.data?.user.role;
  const canCreate = role === 'moderator' || role === 'admin';

  return (
    <Stack>
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Title order={1}>Сборы</Title>
          <Text c="dimmed" mt="xs">
            Список доступных вам сборов с учётом роли и настроек доступа.
          </Text>
        </div>
        <Group wrap="wrap">
          <Select
            label="Статус"
            data={statusOptions}
            value={params.status ?? ALL}
            allowDeselect={false}
            onChange={(value) =>
              setSearchParams(
                withParam(searchParams, 'status', value === ALL ? undefined : (value ?? undefined)),
              )
            }
          />
          {canCreate ? (
            <Button component={Link} to="/collections/new">
              Создать сбор
            </Button>
          ) : null}
        </Group>
      </Group>

      {collectionsQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем сборы" />
        </Center>
      ) : collectionsQuery.isError ? (
        <ErrorAlert
          message={apiErrorMessage(
            collectionsQuery.error,
            'Не удалось загрузить сборы. Попробуйте ещё раз.',
            { validation_failed: 'Проверьте параметры фильтра.' },
          )}
        />
      ) : collectionsQuery.data.items.length === 0 ? (
        <Text c="dimmed">
          {params.status
            ? 'Сборов с таким статусом нет.'
            : 'Пока нет доступных сборов. Когда модератор опубликует сбор, он появится здесь.'}
        </Text>
      ) : (
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {collectionsQuery.data.items.map((collection) => (
              <Card key={collection.id} withBorder radius="md" padding="lg">
                <Stack gap="xs">
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Anchor
                      component={Link}
                      to={`/collections/${collection.id}`}
                      fw={600}
                      lineClamp={2}
                    >
                      {collection.title}
                    </Anchor>
                    <CollectionStatusBadge status={collection.status} />
                  </Group>
                  <Text size="sm" c="dimmed" lineClamp={2}>
                    {collection.goal}
                  </Text>
                  <Text size="sm">
                    {formatCalendarDate(collection.startDate)} —{' '}
                    {formatCalendarDate(collection.endDate)} ·{' '}
                    {collectionTypeLabels[collection.type].toLowerCase()}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {formatAcceptanceWindowHint(collection.startDate, collection.endDate)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    Участников: {collection.memberCount}
                  </Text>
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
          <AppPagination
            page={collectionsQuery.data.page}
            pageSize={collectionsQuery.data.pageSize}
            totalItems={collectionsQuery.data.totalItems}
            onChange={(page) => setSearchParams(withParam(searchParams, 'page', page))}
          />
        </Stack>
      )}
    </Stack>
  );
}
