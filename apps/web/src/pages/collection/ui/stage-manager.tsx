import { Button, Group, Modal, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import {
  type CollectionDetails,
  createCollectionStage,
  deleteCollectionStage,
  type Stage,
  updateCollectionStage,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { invalidateCollectionData } from '../../../entities/collection';
import { runWithSessionRecovery, useCurrentSession } from '../../../entities/session';
import { apiErrorMessage, assertApiSuccess, unwrapApiResult } from '../../../shared/api';
import {
  currentUtcCalendarDate,
  formatAcceptanceWindowHint,
  formatCalendarDate,
} from '../../../shared/lib/dates';
import { formatMoneyInput, formatMoneyMinor, parseMoneyToMinor } from '../../../shared/lib/money';
import { ConfirmDialog, ErrorAlert } from '../../../shared/ui';

function stageErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось изменить этапы. Попробуйте ещё раз.', {
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    forbidden: 'Изменять этапы могут только модераторы и администраторы.',
    not_found: 'Этап или сбор не найден. Обновите страницу.',
    conflict:
      'Изменение конфликтует с текущим состоянием этапов. Проверьте непрерывность дат и то, что этап ещё не начался.',
    validation_failed: 'Проверьте дату окончания и сумму этапа.',
  });
}

type StageDialogState =
  | { kind: 'add' }
  | { kind: 'edit'; stage: Stage }
  | { kind: 'delete'; stage: Stage }
  | null;

function stageStarted(stage: Stage, today: string): boolean {
  return stage.startDate <= today;
}

type StageManagerProps = {
  collection: CollectionDetails;
};

export function StageManager({ collection }: StageManagerProps) {
  const queryClient = useQueryClient();
  const sessionQuery = useCurrentSession();
  const [dialog, setDialog] = useState<StageDialogState>(null);
  const [endDate, setEndDate] = useState('');
  const [amount, setAmount] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const today = currentUtcCalendarDate();
  const stages = (collection.stages ?? []).filter((stage) => !stage.deletedAt);
  const role = sessionQuery.data?.user.role;
  const canModerate =
    role === 'admin' ||
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active'));
  const showAmounts = collection.amountType === 'fixed';

  const mutation = useMutation({
    mutationFn: async (state: NonNullable<StageDialogState>) => {
      const needsAmount = state.kind !== 'delete' && showAmounts;
      const amountMinor = needsAmount ? parseMoneyToMinor(amount) : null;
      if (needsAmount && (amountMinor === null || amountMinor < 1)) {
        throw new Error('form');
      }
      return runWithSessionRecovery(queryClient, async () => {
        if (state.kind === 'delete') {
          await assertApiSuccess(
            await deleteCollectionStage({
              path: { collectionId: collection.id, stageId: state.stage.id },
            }),
          );
          return;
        }
        const body = {
          endDate,
          ...(amountMinor !== null ? { fixedAmountMinor: amountMinor } : {}),
        };
        if (state.kind === 'add') {
          await unwrapApiResult(
            await createCollectionStage({ path: { collectionId: collection.id }, body }),
          );
          return;
        }
        await unwrapApiResult(
          await updateCollectionStage({
            path: { collectionId: collection.id, stageId: state.stage.id },
            body,
          }),
        );
      });
    },
    onSuccess: async () => {
      setDialog(null);
      setFormError(null);
      await invalidateCollectionData(queryClient, collection.id);
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'form') {
        setFormError('Укажите сумму в рублях, например 500 или 500,50');
      }
    },
  });

  const openDialog = (state: NonNullable<StageDialogState>) => {
    mutation.reset();
    setFormError(null);
    if (state.kind === 'edit') {
      setEndDate(state.stage.endDate);
      setAmount(
        state.stage.fixedAmountMinor !== null ? formatMoneyInput(state.stage.fixedAmountMinor) : '',
      );
    } else {
      setEndDate(collection.endDate);
      setAmount('');
    }
    setDialog(state);
  };

  const editing = dialog?.kind === 'add' || dialog?.kind === 'edit';

  return (
    <Stack>
      <Group justify="space-between" align="center" wrap="wrap">
        <Title order={2} size="h4">
          Этапы
        </Title>
        {canModerate ? (
          <Button size="xs" variant="light" onClick={() => openDialog({ kind: 'add' })}>
            Добавить этап
          </Button>
        ) : null}
      </Group>
      {mutation.isError &&
      !(mutation.error instanceof Error && mutation.error.message === 'form') ? (
        <ErrorAlert message={stageErrorMessage(mutation.error)} />
      ) : null}
      <Table.ScrollContainer minWidth={640}>
        <Table striped aria-label="Этапы сбора">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Этап</Table.Th>
              <Table.Th>Период</Table.Th>
              {showAmounts ? <Table.Th>Сумма</Table.Th> : null}
              <Table.Th>Приём</Table.Th>
              {canModerate ? <Table.Th>Действия</Table.Th> : null}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {stages.map((stage) => {
              const lockedStage = collection.status !== 'draft' && stageStarted(stage, today);
              return (
                <Table.Tr key={stage.id}>
                  <Table.Td>{stage.sequence}</Table.Td>
                  <Table.Td>
                    {formatCalendarDate(stage.startDate)} — {formatCalendarDate(stage.endDate)}
                  </Table.Td>
                  {showAmounts ? (
                    <Table.Td>
                      {stage.fixedAmountMinor !== null
                        ? formatMoneyMinor(stage.fixedAmountMinor)
                        : '—'}
                    </Table.Td>
                  ) : null}
                  <Table.Td>
                    <Text size="sm" c="dimmed">
                      {formatAcceptanceWindowHint(stage.startDate, stage.endDate)}
                    </Text>
                  </Table.Td>
                  {canModerate ? (
                    <Table.Td>
                      {lockedStage ? (
                        <Text size="sm" c="dimmed">
                          Уже начался
                        </Text>
                      ) : (
                        <Group gap="xs" wrap="nowrap">
                          <Button
                            size="xs"
                            variant="subtle"
                            aria-label={`Изменить этап ${stage.sequence}`}
                            onClick={() => openDialog({ kind: 'edit', stage })}
                          >
                            Изменить
                          </Button>
                          <Button
                            size="xs"
                            variant="subtle"
                            color="red"
                            aria-label={`Удалить этап ${stage.sequence}`}
                            onClick={() => openDialog({ kind: 'delete', stage })}
                          >
                            Удалить
                          </Button>
                        </Group>
                      )}
                    </Table.Td>
                  ) : null}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Modal
        opened={editing}
        onClose={() => setDialog(null)}
        title={dialog?.kind === 'add' ? 'Новый этап' : 'Изменение этапа'}
        centered
        closeButtonProps={{ 'aria-label': 'Закрыть' }}
      >
        <Stack>
          <Text size="sm" c="dimmed">
            {dialog?.kind === 'add'
              ? 'Новая граница вставляется в календарь этапов: следующие ещё не начавшиеся этапы сдвигаются, непрерывность сохраняется.'
              : 'Можно менять только этапы, которые ещё не начались.'}
          </Text>
          <TextInput
            label="Дата окончания"
            type="date"
            required
            value={endDate}
            error={endDate.length !== 10 ? 'Укажите дату окончания этапа' : undefined}
            onChange={(event) => setEndDate(event.currentTarget.value)}
          />
          {showAmounts ? (
            <TextInput
              label="Сумма, ₽"
              inputMode="decimal"
              required
              value={amount}
              error={formError ?? undefined}
              onChange={(event) => {
                setAmount(event.currentTarget.value);
                setFormError(null);
              }}
            />
          ) : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDialog(null)} disabled={mutation.isPending}>
              Отмена
            </Button>
            <Button
              loading={mutation.isPending}
              disabled={endDate.length !== 10}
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
        opened={dialog?.kind === 'delete'}
        title="Удалить этап?"
        confirmLabel="Удалить"
        confirmColor="red"
        loading={mutation.isPending}
        onConfirm={() => {
          if (dialog) {
            mutation.mutate(dialog);
          }
        }}
        onClose={() => setDialog(null)}
      >
        {dialog?.kind === 'delete'
          ? `Этап ${dialog.stage.sequence} будет удалён, его период объединится со следующим этапом. В сборе должно остаться минимум два этапа.`
          : null}
      </ConfirmDialog>
    </Stack>
  );
}
