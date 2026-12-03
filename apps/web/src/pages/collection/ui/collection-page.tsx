import {
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { Link, useParams } from 'react-router-dom';

import {
  accessLabels,
  amountTypeLabels,
  CollectionStatusBadge,
  collectionTypeLabels,
  paymentMethodLabels,
  useCollection,
} from '../../../entities/collection';
import { useCurrentSession } from '../../../entities/session';
import { apiErrorMessage } from '../../../shared/api';
import { formatAcceptanceWindowHint, formatCalendarDate } from '../../../shared/lib/dates';
import { formatMoneyMinor } from '../../../shared/lib/money';
import { ErrorAlert } from '../../../shared/ui';
import { ContributionManager } from './contribution-manager';
import { LifecycleActions } from './lifecycle-actions';
import { MemberManager } from './member-manager';
import { StageManager } from './stage-manager';

function loadErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось загрузить сбор. Попробуйте ещё раз.', {
    not_found: 'Сбор не найден или у вас нет к нему доступа.',
    validation_failed: 'Сбор не найден или у вас нет к нему доступа.',
  });
}

function stageLabel(
  stages: { id: string }[] | undefined,
  stageId: string | null | undefined,
): string {
  if (!stages || !stageId) return '—';
  const index = stages.findIndex((stage) => stage.id === stageId);
  return index >= 0 ? `Этап ${index + 1}` : '—';
}

export function CollectionPage() {
  const { collectionId = '' } = useParams();
  const collectionQuery = useCollection(collectionId);
  const sessionQuery = useCurrentSession();

  if (collectionQuery.isPending) {
    return (
      <Center py="xl">
        <Loader aria-label="Загружаем сбор" />
      </Center>
    );
  }

  if (collectionQuery.isError) {
    return (
      <Stack>
        <Anchor component={Link} to="/" size="sm">
          ← Все сборы
        </Anchor>
        <ErrorAlert message={loadErrorMessage(collectionQuery.error)} />
      </Stack>
    );
  }

  const collection = collectionQuery.data;
  const role = sessionQuery.data?.user.role;
  const canEdit =
    role === 'admin' ||
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active'));

  return (
    <Stack gap="lg">
      <Anchor component={Link} to="/" size="sm">
        ← Все сборы
      </Anchor>
      <div>
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <div>
            <Group gap="xs" align="center" wrap="wrap">
              <Title order={1}>{collection.title}</Title>
              <CollectionStatusBadge status={collection.status} />
            </Group>
            <Text c="dimmed" mt="xs">
              {collection.goal}
            </Text>
          </div>
          <Group gap="xs">
            {role === 'admin' || role === 'moderator' ? (
              <Button component={Link} to={`/collections/${collection.id}/audit`} variant="subtle">
                Журнал событий
              </Button>
            ) : null}
            {canEdit ? (
              <Button component={Link} to={`/collections/${collection.id}/edit`} variant="light">
                Редактировать
              </Button>
            ) : null}
          </Group>
        </Group>
      </div>

      <LifecycleActions collection={collection} />

      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          <Title order={2} size="h4">
            Параметры
          </Title>
          <Group gap="xl" wrap="wrap">
            <div>
              <Text size="sm" c="dimmed">
                Период
              </Text>
              <Text size="sm">
                {formatCalendarDate(collection.startDate)} —{' '}
                {formatCalendarDate(collection.endDate)}
              </Text>
              <Text size="xs" c="dimmed">
                В вашем часовом поясе:{' '}
                {formatAcceptanceWindowHint(collection.startDate, collection.endDate)}
              </Text>
            </div>
            <div>
              <Text size="sm" c="dimmed">
                Тип
              </Text>
              <Text size="sm">{collectionTypeLabels[collection.type]}</Text>
            </div>
            <div>
              <Text size="sm" c="dimmed">
                Сумма
              </Text>
              <Text size="sm">
                {collection.amountType === 'fixed'
                  ? collection.type === 'regular' && collection.fixedAmountMinor !== null
                    ? `${amountTypeLabels.fixed}: ${formatMoneyMinor(collection.fixedAmountMinor)}`
                    : `${amountTypeLabels.fixed} (по этапам)`
                  : amountTypeLabels.free}
              </Text>
            </div>
            <div>
              <Text size="sm" c="dimmed">
                Способы оплаты
              </Text>
              <Group gap={4}>
                {collection.paymentMethods.map((method) => (
                  <Badge key={method} variant="light" color="gray">
                    {paymentMethodLabels[method]}
                  </Badge>
                ))}
              </Group>
            </div>
            {collection.access !== undefined ? (
              <div>
                <Text size="sm" c="dimmed">
                  Доступ
                </Text>
                <Text size="sm">{accessLabels[collection.access]}</Text>
              </div>
            ) : null}
            {collection.requireReceipt !== undefined ? (
              <div>
                <Text size="sm" c="dimmed">
                  Подтверждающий файл
                </Text>
                <Text size="sm">{collection.requireReceipt ? 'Требуется' : 'Не требуется'}</Text>
              </div>
            ) : null}
            <div>
              <Text size="sm" c="dimmed">
                Участников
              </Text>
              <Text size="sm">{collection.memberCount}</Text>
            </div>
          </Group>
          {collection.description ? (
            <div>
              <Text size="sm" c="dimmed">
                Описание
              </Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {collection.description}
              </Text>
            </div>
          ) : null}
        </Stack>
      </Card>

      {collection.type === 'staged' && collection.stages ? (
        <Card withBorder radius="md" padding="lg">
          <StageManager collection={collection} />
        </Card>
      ) : null}

      {collection.totals ? (
        <Card withBorder radius="md" padding="lg">
          <Stack gap="sm">
            <Title order={2} size="h4">
              Итоги
            </Title>
            <Group gap="xl" wrap="wrap">
              {collection.totals.confirmedAmountMinor !== undefined ? (
                <div>
                  <Text size="sm" c="dimmed">
                    Подтверждено
                  </Text>
                  <Text size="sm">{formatMoneyMinor(collection.totals.confirmedAmountMinor)}</Text>
                </div>
              ) : null}
              {collection.totals.pendingAmountMinor !== undefined ? (
                <div>
                  <Text size="sm" c="dimmed">
                    На проверке
                  </Text>
                  <Text size="sm">{formatMoneyMinor(collection.totals.pendingAmountMinor)}</Text>
                </div>
              ) : null}
              {collection.totals.paidMemberCount !== undefined ? (
                <div>
                  <Text size="sm" c="dimmed">
                    Сдали
                  </Text>
                  <Text size="sm">{collection.totals.paidMemberCount}</Text>
                </div>
              ) : null}
              {collection.totals.unpaidMemberCount !== undefined ? (
                <div>
                  <Text size="sm" c="dimmed">
                    Не сдали
                  </Text>
                  <Text size="sm">{collection.totals.unpaidMemberCount}</Text>
                </div>
              ) : null}
            </Group>
            {collection.totals.stages && collection.totals.stages.length > 0 ? (
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Этап</Table.Th>
                    {collection.totals.stages.some((s) => s.confirmedAmountMinor !== undefined) ? (
                      <Table.Th>Подтверждено</Table.Th>
                    ) : null}
                    {collection.totals.stages.some((s) => s.pendingAmountMinor !== undefined) ? (
                      <Table.Th>На проверке</Table.Th>
                    ) : null}
                    <Table.Th>Сдали</Table.Th>
                    <Table.Th>Не сдали</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {collection.totals.stages.map((stageTotal) => (
                    <Table.Tr key={stageTotal.stageId}>
                      <Table.Td>{stageLabel(collection.stages, stageTotal.stageId)}</Table.Td>
                      {collection.totals?.stages?.some(
                        (s) => s.confirmedAmountMinor !== undefined,
                      ) ? (
                        <Table.Td>
                          {stageTotal.confirmedAmountMinor !== undefined
                            ? formatMoneyMinor(stageTotal.confirmedAmountMinor)
                            : '—'}
                        </Table.Td>
                      ) : null}
                      {collection.totals?.stages?.some(
                        (s) => s.pendingAmountMinor !== undefined,
                      ) ? (
                        <Table.Td>
                          {stageTotal.pendingAmountMinor !== undefined
                            ? formatMoneyMinor(stageTotal.pendingAmountMinor)
                            : '—'}
                        </Table.Td>
                      ) : null}
                      <Table.Td>{stageTotal.paidMemberCount ?? '—'}</Table.Td>
                      <Table.Td>{stageTotal.unpaidMemberCount ?? '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            ) : null}
          </Stack>
        </Card>
      ) : null}

      {collection.members ? <MemberManager collection={collection} /> : null}

      {collection.contributions !== undefined ? (
        <ContributionManager collection={collection} />
      ) : null}
    </Stack>
  );
}
