import { Center, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import {
  type AuditEventPage,
  type ListCollectionAuditEventsData,
  listCollectionAuditEvents,
} from '@pay-tracker/contracts';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';

import { AuditEventsTable } from '../../../entities/audit';
import { useCurrentSession } from '../../../entities/session';
import { apiErrorMessage, isApiProblemError, unwrapApiResult } from '../../../shared/api';
import { DEFAULT_PAGE_SIZE, readPageParam, withParam } from '../../../shared/lib/search-params';
import { AppPagination, ErrorAlert } from '../../../shared/ui';

export function CollectionAuditPage() {
  const { collectionId = '' } = useParams();
  const sessionQuery = useCurrentSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = readPageParam(searchParams);
  const from = searchParams.get('from') ?? '';
  const to = searchParams.get('to') ?? '';

  const queryParams: NonNullable<ListCollectionAuditEventsData['query']> = {
    page,
    pageSize: DEFAULT_PAGE_SIZE,
    ...(from ? { from: `${from}T00:00:00.000Z` } : {}),
    ...(to ? { to: `${to}T23:59:59.999Z` } : {}),
  };

  const auditQuery = useQuery({
    queryKey: ['collection', collectionId, 'audit', queryParams],
    queryFn: async () =>
      unwrapApiResult(
        await listCollectionAuditEvents({ path: { collectionId }, query: queryParams }),
      ),
  });

  function updateParam(key: string, value: string) {
    setSearchParams(withParam(searchParams, key, value), { replace: true });
  }

  const role = sessionQuery.data?.user.role;
  const isForbidden =
    auditQuery.isError &&
    isApiProblemError(auditQuery.error) &&
    auditQuery.error.problem?.status === 403;

  if (role !== 'admin' && role !== 'moderator') {
    return (
      <ErrorAlert message="Журнал событий сбора доступен только модераторам и администраторам." />
    );
  }

  const data: AuditEventPage | undefined = auditQuery.data;

  return (
    <Stack gap="lg">
      <Title order={1}>Журнал событий сбора</Title>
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
      </Group>
      {auditQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем журнал" />
        </Center>
      ) : null}
      {isForbidden ? (
        <ErrorAlert message="Журнал событий сбора доступен только модераторам и администраторам." />
      ) : null}
      {auditQuery.isError && !isForbidden ? (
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
