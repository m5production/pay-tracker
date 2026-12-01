import { Button, Group } from '@mantine/core';
import {
  type CollectionDetails,
  cancelCollection,
  completeCollection,
  publishCollection,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { invalidateCollectionData, storeCollection } from '../../../entities/collection';
import { runWithSessionRecovery, useCurrentSession } from '../../../entities/session';
import { apiErrorMessage, unwrapApiResult } from '../../../shared/api';
import { ConfirmDialog, ErrorAlert } from '../../../shared/ui';

type LifecycleAction = 'publish' | 'complete' | 'cancel';

const actionConfig: Record<
  LifecycleAction,
  { button: string; title: string; body: string; confirm: string; color: string }
> = {
  publish: {
    button: 'Опубликовать',
    title: 'Опубликовать сбор?',
    body: 'После публикации сбор станет виден участникам. Отметки об оплате можно будет ставить начиная с даты начала.',
    confirm: 'Опубликовать',
    color: 'green',
  },
  complete: {
    button: 'Завершить досрочно',
    title: 'Завершить сбор досрочно?',
    body: 'Сбор перейдёт в статус «Завершён». Новые отметки об оплате участники ставить не смогут.',
    confirm: 'Завершить',
    color: 'blue',
  },
  cancel: {
    button: 'Отменить сбор',
    title: 'Отменить сбор?',
    body: 'Отменённый сбор нельзя вернуть в работу. Это действие необратимо.',
    confirm: 'Отменить сбор',
    color: 'red',
  },
};

function transitionErrorMessage(error: unknown): string {
  return apiErrorMessage(error, 'Не удалось изменить статус сбора. Попробуйте ещё раз.', {
    csrf_token_invalid: 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.',
    forbidden: 'Изменять статус сбора могут только модераторы и администраторы.',
    not_found: 'Сбор не найден.',
    invalid_state_transition:
      'Статус сбора уже изменился. Обновите страницу, чтобы увидеть актуальное состояние.',
    conflict:
      'Переход невозможен в текущем состоянии сбора. Проверьте дату начала и обновите страницу.',
    validation_failed: 'Переход невозможен: проверьте параметры сбора, например дату начала.',
  });
}

export function LifecycleActions({ collection }: { collection: CollectionDetails }) {
  const queryClient = useQueryClient();
  const sessionQuery = useCurrentSession();
  const [pendingAction, setPendingAction] = useState<LifecycleAction | null>(null);

  const role = sessionQuery.data?.user.role;
  const canModerate =
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active')) ||
    role === 'admin';

  const mutation = useMutation({
    mutationFn: (action: LifecycleAction) =>
      runWithSessionRecovery(queryClient, async () => {
        const options = { path: { collectionId: collection.id } };
        if (action === 'publish') {
          return unwrapApiResult(await publishCollection(options));
        }
        if (action === 'complete') {
          return unwrapApiResult(await completeCollection(options));
        }
        return unwrapApiResult(await cancelCollection(options));
      }),
    onSuccess: async (updated) => {
      setPendingAction(null);
      storeCollection(queryClient, updated);
      await invalidateCollectionData(queryClient, collection.id);
    },
    onError: () => setPendingAction(null),
  });

  if (!canModerate) {
    return null;
  }

  const available: LifecycleAction[] = [
    ...(collection.status === 'draft' ? (['publish'] as const) : []),
    ...(collection.status === 'active' ? (['complete'] as const) : []),
    ...(collection.status === 'draft' || collection.status === 'active'
      ? (['cancel'] as const)
      : []),
  ];

  if (available.length === 0) {
    return null;
  }

  return (
    <>
      {mutation.isError ? <ErrorAlert message={transitionErrorMessage(mutation.error)} /> : null}
      <Group wrap="wrap">
        {available.map((action) => (
          <Button
            key={action}
            variant={action === 'cancel' ? 'light' : 'filled'}
            color={actionConfig[action].color}
            onClick={() => {
              mutation.reset();
              setPendingAction(action);
            }}
          >
            {actionConfig[action].button}
          </Button>
        ))}
      </Group>
      <ConfirmDialog
        opened={pendingAction !== null}
        title={pendingAction ? actionConfig[pendingAction].title : ''}
        confirmLabel={pendingAction ? actionConfig[pendingAction].confirm : ''}
        confirmColor={pendingAction ? actionConfig[pendingAction].color : 'blue'}
        loading={mutation.isPending}
        onConfirm={() => {
          if (pendingAction) {
            mutation.mutate(pendingAction);
          }
        }}
        onClose={() => setPendingAction(null)}
      >
        {pendingAction ? actionConfig[pendingAction].body : null}
      </ConfirmDialog>
    </>
  );
}
