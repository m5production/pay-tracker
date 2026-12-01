import { Center, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import {
  type AuditEventPage,
  type ListAuditEventsData,
  listAuditEvents,
} from '@pay-tracker/contracts';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

import { AuditEventsTable } from '../../../entities/audit';
import { useCurrentSession } from '../../../entities/session';
import { apiErrorMessage, unwrapApiResult } from '../../../shared/api';
import { DEFAULT_PAGE_SIZE, readPageParam, withParam } from '../../../shared/lib/search-params';
import { AppPagination, ErrorAlert } from '../../../shared/ui';

type AuditListParams = NonNullable<ListAuditEventsData['query']>;

export function AdminAuditPage() {
  const sessionQuery = useCurrentSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = readPageParam(searchParams);
  const from = searchParams.get('from') ?? '';
  const to = searchParams.get('to') ?? '';
  const eventType = searchParams.get('eventType') ?? '';
  const collectionId = searchParams.get('collectionId') ?? '';

  const queryParams: AuditListParams = {
    page,
    pageSize: DEFAULT_PAGE_SIZE,
    ...(from ? { from: `${from}T00:00:00.000Z` } : {}),
    ...(to ? { to: `${to}T23:59:59.999Z` } : {}),
    ...(eventType ? { eventType } : {}),
    ...(collectionId ? { collectionId } : {}),
  };

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit', queryParams],
    queryFn: async () => unwrapApiResult(await listAuditEvents({ query: queryParams })),
  });

  function updateParam(key: string, value: string) {
    setSearchParams(withParam(withParam(searchParams, key, value), 'page', ''), { replace: true });
  }

  if (sessionQuery.data?.user.role !== 'admin') {
    return <ErrorAlert message="Раздел доступен только администраторам." />;
  }

  const data: AuditEventPage | undefined = auditQuery.data;

  return (
    <Stack gap="lg">
      <Title order={1}>Журнал событий</Title>
      <Group gap="sm" align="flex-end" wrap="wrap">
        <TextInput
          label="С даты"
          type="date"
          value={from}
          onChange={(event) => updateParam('from', event.currentTarget.value)}
        />
        <TextInput
          label="По дату"
          type="date"
          value={to}
          onChange={(event) => updateParam('to', event.currentTarget.value)}
        />
        <TextInput
          label="Тип события"
          placeholder="например collection.updated"
          value={eventType}
          onChange={(event) => updateParam('eventType', event.currentTarget.value)}
        />
        <TextInput
          label="ID сбора"
          placeholder="UUID"
          value={collectionId}
          onChange={(event) => updateParam('collectionId', event.currentTarget.value)}
        />
      </Group>
      {auditQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем журнал" />
        </Center>
      ) : null}
      {auditQuery.isError ? (
        <ErrorAlert
          message={apiErrorMessage(
            auditQuery.error,
            'Не удалось загрузить журнал событий. Попробуйте ещё раз.',
          )}
        />
      ) : null}
      {data ? (
        <>
          {data.items.length === 0 ? (
            <Text c="dimmed">Событий не найдено</Text>
          ) : (
            <AuditEventsTable events={data.items} />
          )}
          <AppPagination
            page={data.page}
            pageSize={data.pageSize}
            totalItems={data.totalItems}
            onChange={(next) =>
              setSearchParams(withParam(searchParams, 'page', String(next)), { replace: true })
            }
          />
        </>
      ) : null}
    </Stack>
  );
}
