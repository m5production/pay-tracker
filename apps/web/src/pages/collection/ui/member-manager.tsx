import {
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  addCollectionMember,
  type CollectionDetails,
  type Member,
  removeCollectionMember,
  restoreCollectionMember,
  updateCollectionMember,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { invalidateCollectionData } from '../../../entities/collection';
import { runWithSessionRecovery, useCurrentSession } from '../../../entities/session';
import { UserStatusBadge, useUserDirectory } from '../../../entities/user';
import { apiErrorMessage, assertApiSuccess, unwrapApiResult } from '../../../shared/api';
import { formatCalendarDate } from '../../../shared/lib/dates';
import { ConfirmDialog, ErrorAlert } from '../../../shared/ui';

function memberErrorMessage(error: unknown, fallback: string): string {
  return apiErrorMessage(error, fallback, {
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    forbidden: 'Управлять участниками могут только модераторы и администраторы.',
    not_found: 'Участник или сбор не найден. Обновите страницу.',
    member_already_exists: 'Этот пользователь уже есть в списке участников сбора.',
    member_has_active_contribution:
      'У участника есть действующий взнос. Сначала отклоните или снимите отметку об оплате, затем повторите действие.',
    validation_failed: 'Проверьте выбранные значения и попробуйте ещё раз.',
    conflict: 'Действие конфликтует с текущим состоянием сбора. Обновите страницу.',
  });
}

function stageErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось изменить первый этап участия. Попробуйте ещё раз.', {
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    forbidden: 'Управлять участниками могут только модераторы и администраторы.',
    not_found: 'Участник или сбор не найден. Обновите страницу.',
    member_has_active_contribution:
      'Нельзя сделать первым этапом участия этап позже того, за который у участника уже есть действующий взнос.',
    validation_failed: 'Проверьте выбранный этап и попробуйте ещё раз.',
    conflict: 'Действие конфликтует с текущим состоянием сбора. Обновите страницу.',
  });
}

type MemberDialogState =
  | { kind: 'add' }
  | { kind: 'remove'; member: Member }
  | { kind: 'restore'; member: Member }
  | { kind: 'startStage'; member: Member }
  | null;

export function MemberManager({ collection }: { collection: CollectionDetails }) {
  const queryClient = useQueryClient();
  const sessionQuery = useCurrentSession();
  const [dialog, setDialog] = useState<MemberDialogState>(null);
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [startStageId, setStartStageId] = useState<string | null>(null);

  const role = sessionQuery.data?.user.role;
  const canModerate =
    role === 'admin' ||
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active'));
  const isStaged = collection.type === 'staged';
  const stages = (collection.stages ?? []).filter((stage) => !stage.deletedAt);
  const members = collection.members ?? [];

  const directoryQuery = useUserDirectory(userSearch, dialog?.kind === 'add');

  const mutation = useMutation({
    mutationFn: async (state: NonNullable<MemberDialogState>) =>
      runWithSessionRecovery(queryClient, async () => {
        if (state.kind === 'add') {
          if (!selectedUserId) {
            throw new Error('form');
          }
          await unwrapApiResult(
            await addCollectionMember({
              path: { collectionId: collection.id },
              body: {
                userId: selectedUserId,
                ...(isStaged && startStageId ? { startStageId } : {}),
              },
            }),
          );
          return;
        }
        if (state.kind === 'remove') {
          await assertApiSuccess(
            await removeCollectionMember({
              path: { collectionId: collection.id, memberId: state.member.id },
            }),
          );
          return;
        }
        if (state.kind === 'restore') {
          await unwrapApiResult(
            await restoreCollectionMember({
              path: { collectionId: collection.id, memberId: state.member.id },
            }),
          );
          return;
        }
        if (!startStageId) {
          throw new Error('form');
        }
        await unwrapApiResult(
          await updateCollectionMember({
            path: { collectionId: collection.id, memberId: state.member.id },
            body: { startStageId },
          }),
        );
      }),
    onSuccess: async () => {
      setDialog(null);
      setSelectedUserId(null);
      setUserSearch('');
      await invalidateCollectionData(queryClient, collection.id);
    },
  });

  const openDialog = (state: NonNullable<MemberDialogState>) => {
    mutation.reset();
    setSelectedUserId(null);
    setUserSearch('');
    if (state.kind === 'startStage') {
      setStartStageId(state.member.startStageId);
    } else {
      setStartStageId(null);
    }
    setDialog(state);
  };

  const stageOptions = stages.map((stage) => ({
    value: stage.id,
    label: `Этап ${stage.sequence}: ${formatCalendarDate(stage.startDate)} — ${formatCalendarDate(stage.endDate)}`,
  }));

  const directoryOptions = (directoryQuery.data?.items ?? [])
    .filter((user) => !members.some((member) => member.user.id === user.id))
    .map((user) => ({
      value: user.id,
      label: `${user.displayName} (${user.email})`,
    }));

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Title order={2} size="h4">
            Участники
          </Title>
          {canModerate ? (
            <Button size="xs" variant="light" onClick={() => openDialog({ kind: 'add' })}>
              Добавить участника
            </Button>
          ) : null}
        </Group>
        {mutation.isError &&
        !(mutation.error instanceof Error && mutation.error.message === 'form') ? (
          <ErrorAlert
            message={
              dialog?.kind === 'startStage'
                ? stageErrorMessage(mutation.error)
                : memberErrorMessage(
                    mutation.error,
                    'Не удалось изменить список участников. Попробуйте ещё раз.',
                  )
            }
          />
        ) : null}
        {members.length === 0 ? (
          <Text size="sm" c="dimmed">
            В сборе пока нет участников.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={480}>
            <Table striped aria-label="Участники сбора">
              <Table.Tbody>
                {members.map((member) => (
                  <Table.Tr key={member.id}>
                    <Table.Td>
                      {member.user.displayName}
                      {member.user.deletedAt ? (
                        <Text component="span" size="sm" c="dimmed">
                          {' '}
                          (удалён)
                        </Text>
                      ) : null}
                    </Table.Td>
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
                    {isStaged ? (
                      <Table.Td>
                        {(() => {
                          const stage = stages.find((item) => item.id === member.startStageId);
                          return stage
                            ? `с этапа ${stage.sequence}`
                            : member.startStageId
                              ? 'этап удалён'
                              : '—';
                        })()}
                      </Table.Td>
                    ) : null}
                    {canModerate ? (
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          {isStaged && member.status === 'active' ? (
                            <Button
                              size="xs"
                              variant="subtle"
                              aria-label={`Изменить первый этап участия: ${member.user.displayName}`}
                              onClick={() => openDialog({ kind: 'startStage', member })}
                            >
                              Этап
                            </Button>
                          ) : null}
                          {member.status === 'active' ? (
                            <Button
                              size="xs"
                              variant="subtle"
                              color="red"
                              aria-label={`Исключить участника ${member.user.displayName}`}
                              onClick={() => openDialog({ kind: 'remove', member })}
                            >
                              Исключить
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="subtle"
                              aria-label={`Вернуть участника ${member.user.displayName}`}
                              onClick={() => openDialog({ kind: 'restore', member })}
                            >
                              Вернуть
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    ) : null}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>

      <Modal
        opened={dialog?.kind === 'add'}
        onClose={() => setDialog(null)}
        title="Добавить участника"
        centered
        closeButtonProps={{ 'aria-label': 'Закрыть' }}
      >
        <Stack>
          <TextInput
            label="Поиск пользователя"
            placeholder="Имя или e-mail"
            value={userSearch}
            onChange={(event) => setUserSearch(event.currentTarget.value)}
          />
          <Select
            label="Пользователь"
            placeholder={directoryQuery.isPending ? 'Загрузка…' : 'Выберите пользователя'}
            data={directoryOptions}
            value={selectedUserId}
            onChange={setSelectedUserId}
            nothingFoundMessage="Активные пользователи не найдены"
          />
          {isStaged ? (
            <Select
              label="Первый этап участия"
              description="Если не выбран, будет установлен текущий этап на дату добавления"
              data={stageOptions}
              value={startStageId}
              onChange={setStartStageId}
              clearable
            />
          ) : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDialog(null)} disabled={mutation.isPending}>
              Отмена
            </Button>
            <Button
              loading={mutation.isPending}
              disabled={!selectedUserId}
              onClick={() => {
                if (dialog) {
                  mutation.mutate(dialog);
                }
              }}
            >
              Добавить
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={dialog?.kind === 'startStage'}
        onClose={() => setDialog(null)}
        title="Первый этап участия"
        centered
        closeButtonProps={{ 'aria-label': 'Закрыть' }}
      >
        <Stack>
          <Text size="sm" c="dimmed">
            Этапы до первого этапа участия для участника не учитываются. Нельзя выбрать этап позже
            того, за который у участника уже есть действующий взнос.
          </Text>
          <Select
            label="Первый этап участия"
            data={stageOptions}
            value={startStageId}
            onChange={setStartStageId}
            allowDeselect={false}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDialog(null)} disabled={mutation.isPending}>
              Отмена
            </Button>
            <Button
              loading={mutation.isPending}
              disabled={!startStageId}
              onClick={() => {
                if (dialog) {
                  mutation.mutate(dialog);
                }
              }}
            >
              Сохранить
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmDialog
        opened={dialog?.kind === 'remove'}
        title="Исключить участника?"
        confirmLabel="Исключить"
        confirmColor="red"
        loading={mutation.isPending}
        onConfirm={() => {
          if (dialog) {
            mutation.mutate(dialog);
          }
        }}
        onClose={() => setDialog(null)}
      >
        {dialog?.kind === 'remove' ? (
          <>
            {collection.type === 'regular'
              ? `${dialog.member.user.displayName} будет исключён из сбора. Взносы участника сохранятся, но участник потеряет доступ к закрытому сбору. Исключить нельзя, если у участника есть действующий взнос.`
              : `${dialog.member.user.displayName} будет исключён из сбора. Взносы участника сохранятся, и он сохранит доступ к информации о сборе на момент исключения.`}
          </>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        opened={dialog?.kind === 'restore'}
        title="Вернуть участника?"
        confirmLabel="Вернуть"
        confirmColor="green"
        loading={mutation.isPending}
        onConfirm={() => {
          if (dialog) {
            mutation.mutate(dialog);
          }
        }}
        onClose={() => setDialog(null)}
      >
        {dialog?.kind === 'restore'
          ? `${dialog.member.user.displayName} снова станет участником сбора.${collection.type === 'staged' ? ' Его прежние взносы снова будут учитываться.' : ''}`
          : null}
      </ConfirmDialog>
    </Card>
  );
}
