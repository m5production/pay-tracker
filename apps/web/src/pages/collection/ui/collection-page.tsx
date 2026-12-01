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
import { UserStatusBadge } from '../../../entities/user';
import { apiErrorMessage } from '../../../shared/api';
import { formatAcceptanceWindowHint, formatCalendarDate } from '../../../shared/lib/dates';
import { formatMoneyMinor } from '../../../shared/lib/money';
import { ErrorAlert } from '../../../shared/ui';
import { LifecycleActions } from './lifecycle-actions';
import { StageManager } from './stage-manager';

function loadErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось загрузить сбор. Попробуйте ещё раз.', {
    not_found: 'Сбор не найден или у вас нет к нему доступа.',
    validation_failed: 'Сбор не найден или у вас нет к нему доступа.',
  });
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
          {canEdit ? (
            <Button component={Link} to={`/collections/${collection.id}/edit`} variant="light">
              Редактировать
            </Button>
          ) : null}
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
          </Stack>
        </Card>
      ) : null}

      {collection.members && collection.members.length > 0 ? (
        <Card withBorder radius="md" padding="lg">
          <Stack gap="sm">
            <Title order={2} size="h4">
              Участники
            </Title>
            <Table.ScrollContainer minWidth={480}>
              <Table striped aria-label="Участники сбора">
                <Table.Tbody>
                  {collection.members.map((member) => (
                    <Table.Tr key={member.id}>
                      <Table.Td>{member.user.displayName}</Table.Td>
                      <Table.Td>
                        <UserStatusBadge status={member.user.status} />
                      </Table.Td>
                      <Table.Td>
                        {member.status === 'removed' ? (
                          <Badge color="gray" variant="light">
                            Исключён
                          </Badge>
                        ) : null}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Stack>
        </Card>
      ) : null}

      <Text size="sm" c="dimmed">
        Отметки об оплате, файлы и комментарии появятся в этом разделе на следующих этапах
        разработки.
      </Text>
    </Stack>
  );
}
