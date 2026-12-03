import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Fieldset,
  Group,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { type CollectionDetails, createCollection, updateCollection } from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';

import {
  invalidateCollectionData,
  paymentMethodLabels,
  storeCollection,
} from '../../../../entities/collection';
import { runWithSessionRecovery } from '../../../../entities/session';
import { apiErrorMessage, unwrapApiResult } from '../../../../shared/api';
import { formatAcceptanceWindowHint } from '../../../../shared/lib/dates';
import { ErrorAlert } from '../../../../shared/ui';
import {
  type CollectionFormValues,
  collectionStarted,
  createCollectionFormSchema,
  defaultFormValues,
  formValuesFromCollection,
  newStageKey,
  toCreateRequest,
  toUpdateRequest,
} from '../model/form';
import { StageEditor } from './stage-editor';

const CSRF_MESSAGE = 'Не удалось подтвердить безопасность запроса. Попробуйте ещё раз.';

function formErrorMessage(error: unknown, fallback: string): string {
  return apiErrorMessage(error, fallback, {
    csrf_token_invalid: CSRF_MESSAGE,
    forbidden: 'Создавать и изменять сборы могут только модераторы и администраторы.',
    not_found: 'Сбор не найден. Возможно, он был изменён или отменён.',
    conflict:
      'Изменение конфликтует с текущим состоянием сбора. Обновите страницу и проверьте заблокированные после начала поля.',
    validation_failed: 'Проверьте введённые данные.',
  });
}

type CollectionFormProps = { mode: 'create' } | { mode: 'edit'; collection: CollectionDetails };

export function CollectionForm(props: CollectionFormProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const locked =
    props.mode === 'edit' &&
    props.collection.status !== 'draft' &&
    collectionStarted(props.collection.startDate);
  const form = useForm<CollectionFormValues>({
    resolver: zodResolver(
      createCollectionFormSchema({
        locked,
        ...(props.mode === 'edit' ? { originalEndDate: props.collection.endDate } : {}),
      }),
    ),
    defaultValues:
      props.mode === 'edit' ? formValuesFromCollection(props.collection) : defaultFormValues(),
    mode: 'onBlur',
  });

  const mutation = useMutation({
    mutationFn: async (values: CollectionFormValues) => {
      if (props.mode === 'create') {
        return runWithSessionRecovery(queryClient, async () =>
          unwrapApiResult(await createCollection({ body: toCreateRequest(values) })),
        );
      }
      const original = props.collection;
      return runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(
          await updateCollection({
            path: { collectionId: original.id },
            body: toUpdateRequest(values, original, locked),
          }),
        ),
      );
    },
    onSuccess: async (collection) => {
      storeCollection(queryClient, collection);
      await invalidateCollectionData(queryClient);
      navigate(`/collections/${collection.id}`);
    },
  });

  const type = form.watch('type');
  const amountType = form.watch('amountType');
  const startDate = form.watch('startDate');
  const endDate = form.watch('endDate');
  const errors = form.formState.errors;
  const datesValid =
    !errors.startDate && !errors.endDate && startDate.length === 10 && endDate.length === 10;

  return (
    <Card withBorder radius="md" padding="xl">
      <Stack>
        {mutation.isError ? (
          <ErrorAlert
            message={formErrorMessage(
              mutation.error,
              props.mode === 'create'
                ? 'Не удалось создать сбор. Попробуйте ещё раз.'
                : 'Не удалось сохранить сбор. Попробуйте ещё раз.',
            )}
          />
        ) : null}
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} noValidate>
          <Stack gap="lg">
            <Fieldset legend="Основное">
              <Stack>
                <TextInput
                  label="Название"
                  required
                  error={errors.title?.message}
                  {...form.register('title')}
                />
                <TextInput
                  label="Цель"
                  required
                  description="Краткая цель сбора, до 500 символов"
                  error={errors.goal?.message}
                  {...form.register('goal')}
                />
                <Textarea
                  label="Описание"
                  description="Подробности и ссылки на материалы"
                  autosize
                  minRows={3}
                  error={errors.description?.message}
                  {...form.register('description')}
                />
              </Stack>
            </Fieldset>

            <Fieldset legend="Сроки приёма">
              <Stack>
                <Group align="flex-start" wrap="wrap">
                  <TextInput
                    label="Дата начала"
                    type="date"
                    required
                    disabled={locked}
                    description={locked ? 'После начала сбора изменить нельзя' : undefined}
                    error={errors.startDate?.message}
                    {...form.register('startDate')}
                  />
                  <TextInput
                    label="Дата окончания"
                    type="date"
                    required
                    error={errors.endDate?.message}
                    {...form.register('endDate')}
                  />
                </Group>
                {datesValid ? (
                  <Text size="sm" c="dimmed">
                    В вашем часовом поясе: {formatAcceptanceWindowHint(startDate, endDate)}.
                  </Text>
                ) : null}
              </Stack>
            </Fieldset>

            <Fieldset legend="Тип и сумма">
              <Stack>
                <div>
                  <Text size="sm" fw={500} mb={4}>
                    Тип сбора
                  </Text>
                  <SegmentedControl
                    value={type}
                    disabled={locked}
                    data={[
                      { value: 'regular', label: 'Обычный' },
                      { value: 'staged', label: 'Многоэтапный' },
                    ]}
                    onChange={(value) => {
                      form.setValue('type', value as CollectionFormValues['type'], {
                        shouldValidate: false,
                      });
                      if (
                        value === 'staged' &&
                        form.getValues('stages').length === 0 &&
                        startDate.length === 10 &&
                        endDate.length === 10
                      ) {
                        const middle = new Date(
                          (Date.parse(`${startDate}T00:00:00Z`) +
                            Date.parse(`${endDate}T00:00:00Z`)) /
                            2,
                        )
                          .toISOString()
                          .slice(0, 10);
                        form.setValue('stages', [
                          {
                            key: newStageKey(),
                            endDate: middle,
                            fixedAmount: form.getValues('fixedAmount'),
                          },
                          {
                            key: newStageKey(),
                            endDate,
                            fixedAmount: form.getValues('fixedAmount'),
                          },
                        ]);
                      }
                    }}
                  />
                  {locked ? (
                    <Text size="xs" c="dimmed" mt={4}>
                      После начала сбора тип изменить нельзя.
                    </Text>
                  ) : null}
                </div>
                <div>
                  <Text size="sm" fw={500} mb={4}>
                    Сумма
                  </Text>
                  <SegmentedControl
                    value={amountType}
                    disabled={locked}
                    data={[
                      { value: 'fixed', label: 'Фиксированная' },
                      { value: 'free', label: 'Свободная' },
                    ]}
                    onChange={(value) =>
                      form.setValue('amountType', value as CollectionFormValues['amountType'])
                    }
                  />
                </div>
                {type === 'regular' && amountType === 'fixed' ? (
                  <TextInput
                    label="Сумма с участника, ₽"
                    inputMode="decimal"
                    required
                    disabled={locked}
                    description={locked ? 'После начала сбора изменить нельзя' : undefined}
                    error={errors.fixedAmount?.message}
                    {...form.register('fixedAmount')}
                  />
                ) : null}
                {type === 'staged' && locked ? (
                  <Alert color="yellow" title="Этапы редактируются отдельно">
                    Сбор уже начался: этапы меняются на странице сбора, причём только те, что ещё не
                    начались.
                  </Alert>
                ) : null}
              </Stack>
            </Fieldset>

            {type === 'staged' && !locked ? (
              <StageEditor
                form={form}
                {...(props.mode === 'edit' ? { collectionId: props.collection.id } : {})}
                startDate={startDate}
                amountType={amountType}
              />
            ) : null}

            <Fieldset legend="Способы оплаты">
              <Stack gap="xs">
                <Checkbox
                  label={paymentMethodLabels.bank_transfer}
                  disabled={
                    locked &&
                    props.mode === 'edit' &&
                    props.collection.paymentMethods.includes('bank_transfer')
                  }
                  {...form.register('bankTransfer')}
                />
                <Checkbox
                  label={paymentMethodLabels.cash}
                  disabled={
                    locked &&
                    props.mode === 'edit' &&
                    props.collection.paymentMethods.includes('cash')
                  }
                  {...form.register('cash')}
                />
                {errors.bankTransfer?.message ? (
                  <Text size="sm" c="red">
                    {errors.bankTransfer.message}
                  </Text>
                ) : null}
                {locked ? (
                  <Text size="xs" c="dimmed">
                    После начала сбора способ оплаты можно добавить, но нельзя убрать.
                  </Text>
                ) : null}
              </Stack>
            </Fieldset>

            <Fieldset legend="Подтверждающий файл и доступ">
              <Stack>
                <Switch
                  label="Требовать подтверждающий файл для безналичных отметок участников"
                  disabled={
                    locked && props.mode === 'edit' && props.collection.requireReceipt === false
                  }
                  {...form.register('requireReceipt')}
                />
                {locked ? (
                  <Text size="xs" c="dimmed">
                    После начала сбора требование файла можно только выключить.
                  </Text>
                ) : null}
                <div>
                  <Text size="sm" fw={500} mb={4}>
                    Доступ к сбору
                  </Text>
                  <SegmentedControl
                    value={form.watch('access')}
                    data={[
                      { value: 'closed', label: 'Закрытый' },
                      { value: 'open', label: 'Открытый' },
                    ]}
                    onChange={(value) =>
                      form.setValue('access', value as CollectionFormValues['access'])
                    }
                  />
                  <Text size="xs" c="dimmed" mt={4}>
                    Открытый сбор виден всем пользователям, закрытый — только участникам,
                    модераторам и администраторам.
                  </Text>
                </div>
              </Stack>
            </Fieldset>

            <Fieldset legend="Видимость для участников">
              <Stack gap="xs">
                <Switch
                  label="Участники видят друг друга"
                  {...form.register('visibilityMembers')}
                />
                <Switch label="Участники видят суммы" {...form.register('visibilityAmounts')} />
                <Switch
                  label="Участники видят комментарии"
                  {...form.register('visibilityComments')}
                />
              </Stack>
            </Fieldset>

            <Group justify="flex-end">
              <Button variant="default" onClick={() => navigate(-1)} disabled={mutation.isPending}>
                Отмена
              </Button>
              <Button type="submit" loading={mutation.isPending}>
                {props.mode === 'create' ? 'Создать черновик' : 'Сохранить изменения'}
              </Button>
            </Group>
          </Stack>
        </form>
        {props.mode === 'create' ? (
          <Alert color="blue" title="Сначала черновик">
            Сбор создаётся как черновик: его видят только модераторы и администраторы. Участниками
            автоматически станут все активные пользователи. Публикация выполняется отдельно на
            странице сбора.
          </Alert>
        ) : null}
      </Stack>
    </Card>
  );
}
