import {
  Alert,
  Badge,
  Card,
  Center,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { getMyStatistics } from '@pay-tracker/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import { apiErrorMessage, unwrapApiResult } from '../../../shared/api';
import {
  currentUtcCalendarDate,
  formatCalendarDate,
  shiftCalendarDate,
} from '../../../shared/lib/dates';
import { formatMoneyMinor } from '../../../shared/lib/money';
import { withParam } from '../../../shared/lib/search-params';
import { ErrorAlert } from '../../../shared/ui';

const statusLabels: Record<string, string> = {
  pending: 'Заявлен',
  confirmed: 'Подтверждён',
  rejected: 'Отклонён',
  revoked: 'Отменён',
};

const statusColors: Record<string, string> = {
  pending: 'yellow',
  confirmed: 'green',
  rejected: 'red',
  revoked: 'gray',
};

function defaultPeriod(): { from: string; to: string } {
  const to = currentUtcCalendarDate();
  return { from: shiftCalendarDate(to, -90), to };
}

export function StatisticsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const defaults = defaultPeriod();
  const from = searchParams.get('from') ?? defaults.from;
  const to = searchParams.get('to') ?? defaults.to;

  const statisticsQuery = useQuery({
    queryKey: ['statistics', 'me', from, to],
    queryFn: async () => unwrapApiResult(await getMyStatistics({ query: { from, to } })),
  });

  function updateParam(key: string, value: string) {
    setSearchParams(withParam(searchParams, key, value), { replace: true });
  }

  const statistics = statisticsQuery.data;

  return (
    <Stack gap="lg">
      <Title order={1}>Моя статистика</Title>
      <Group gap="sm" align="flex-end">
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
      {statisticsQuery.isPending ? (
        <Center py="xl">
          <Loader aria-label="Загружаем статистику" />
        </Center>
      ) : null}
      {statisticsQuery.isError ? (
        <ErrorAlert
          message={apiErrorMessage(
            statisticsQuery.error,
            'Не удалось загрузить статистику. Попробуйте ещё раз.',
          )}
        />
      ) : null}
      {statistics ? (
        <>
          <Card withBorder>
            <Stack gap={4}>
              <Text size="lg" fw={600}>
                Подтверждено за период: {formatMoneyMinor(statistics.totalConfirmedAmountMinor)}
              </Text>
              <Text size="sm" c="dimmed">
                В итог входят только подтверждённые взносы с датой оплаты внутри выбранного периода.
                Блок «Не оплачено» показывает ваши текущие обязательства активного участника по
                сборам периода и не зависит от сроков отдельных этапов.
              </Text>
            </Stack>
          </Card>
          {statistics.collections.length === 0 ? (
            <Alert color="blue">За выбранный период сборов не найдено</Alert>
          ) : (
            statistics.collections.map((entry) => (
              <Card key={entry.collectionId} withBorder>
                <Stack gap="sm">
                  <Group justify="space-between">
                    <Text
                      fw={600}
                      component={Link}
                      to={`/collections/${entry.collectionId}`}
                      c="inherit"
                    >
                      {entry.title}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {formatCalendarDate(entry.startDate)} — {formatCalendarDate(entry.endDate)}
                    </Text>
                  </Group>
                  {entry.contributions.length > 0 ? (
                    <Table>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Дата оплаты</Table.Th>
                          <Table.Th>Сумма</Table.Th>
                          <Table.Th>Статус</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {entry.contributions.map((contribution) => (
                          <Table.Tr key={contribution.id}>
                            <Table.Td>{formatCalendarDate(contribution.paymentDate)}</Table.Td>
                            <Table.Td>
                              {contribution.amountMinor !== undefined
                                ? formatMoneyMinor(contribution.amountMinor)
                                : '—'}
                            </Table.Td>
                            <Table.Td>
                              <Badge color={statusColors[contribution.status] ?? 'gray'}>
                                {statusLabels[contribution.status] ?? contribution.status}
                              </Badge>
                            </Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  ) : (
                    <Text size="sm" c="dimmed">
                      Взносов за период нет
                    </Text>
                  )}
                  {entry.unpaid.length > 0 ? (
                    <Stack gap={4}>
                      <Text size="sm" fw={600}>
                        Не оплачено:
                      </Text>
                      {entry.unpaid.map((obligation) => (
                        <Text
                          key={`${obligation.stageId ?? 'collection'}-${obligation.dueDate}`}
                          size="sm"
                          c="red"
                        >
                          до {formatCalendarDate(obligation.dueDate)}
                          {obligation.amountMinor !== undefined && obligation.amountMinor !== null
                            ? ` — ${formatMoneyMinor(obligation.amountMinor)}`
                            : ''}
                        </Text>
                      ))}
                    </Stack>
                  ) : null}
                </Stack>
              </Card>
            ))
          )}
        </>
      ) : null}
    </Stack>
  );
}
