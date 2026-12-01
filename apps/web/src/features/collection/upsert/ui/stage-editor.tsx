import { Alert, Button, Fieldset, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { previewCollectionStages, type StageInput } from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';

import { runWithSessionRecovery } from '../../../../entities/session';
import { unwrapApiResult } from '../../../../shared/api';
import {
  formatCalendarDate,
  generateStageEndDates,
  shiftCalendarDate,
} from '../../../../shared/lib/dates';
import { formatMoneyInput } from '../../../../shared/lib/money';
import { type CollectionFormValues, newStageKey } from '../model/form';

type StageEditorProps = {
  form: UseFormReturn<CollectionFormValues>;
  collectionId?: string | undefined;
  startDate: string;
  amountType: 'fixed' | 'free';
};

export function StageEditor({ form, collectionId, startDate, amountType }: StageEditorProps) {
  const queryClient = useQueryClient();
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>('monthly');
  const [preview, setPreview] = useState<StageInput[] | null>(null);
  const stages = form.watch('stages');
  const stageErrors = form.formState.errors.stages;
  const showAmounts = amountType === 'fixed';

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (!collectionId) {
        return {
          stages: generateStageEndDates(startDate, form.getValues('endDate'), frequency).map(
            (endDate) => ({ endDate }),
          ),
        };
      }
      return runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(
          await previewCollectionStages({
            path: { collectionId },
            body: { frequency },
          }),
        ),
      );
    },
    onSuccess: (data) => setPreview(data.stages),
  });

  const updateStage = (index: number, patch: Partial<{ endDate: string; fixedAmount: string }>) => {
    const next = stages.map((stage, i) => (i === index ? { ...stage, ...patch } : stage));
    form.setValue('stages', next, { shouldValidate: form.formState.isSubmitted });
  };

  const addStage = () => {
    const last = stages[stages.length - 1];
    const fallback = last ? shiftCalendarDate(last.endDate, 7) : startDate;
    form.setValue('stages', [
      ...stages,
      { key: newStageKey(), endDate: fallback, fixedAmount: '' },
    ]);
  };

  const removeStage = (index: number) => {
    form.setValue(
      'stages',
      stages.filter((_, i) => i !== index),
      { shouldValidate: form.formState.isSubmitted },
    );
  };

  const applyPreview = () => {
    if (!preview) return;
    const uniformAmount = preview.find((stage) => stage.fixedAmountMinor)?.fixedAmountMinor;
    form.setValue(
      'stages',
      preview.map((stage) => ({
        key: newStageKey(),
        endDate: stage.endDate,
        fixedAmount:
          stage.fixedAmountMinor !== undefined
            ? formatMoneyInput(stage.fixedAmountMinor)
            : uniformAmount
              ? formatMoneyInput(uniformAmount)
              : '',
      })),
      { shouldValidate: true },
    );
    setPreview(null);
  };

  return (
    <Fieldset legend="Этапы">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Первый этап начинается в дату начала сбора, каждый следующий — на следующий день после
          окончания предыдущего. Последний этап должен заканчиваться в дату окончания сбора.
        </Text>
        {typeof stageErrors?.message === 'string' ? (
          <Text size="sm" c="red">
            {stageErrors.message}
          </Text>
        ) : null}
        {stages.map((stage, index) => {
          const errors = Array.isArray(stageErrors) ? stageErrors[index] : undefined;
          return (
            <Group key={stage.key} align="flex-start" wrap="wrap" gap="sm">
              <Text size="sm" fw={500} mt={8} w={90}>
                Этап {index + 1}
              </Text>
              <TextInput
                label="Дата окончания"
                type="date"
                required
                value={stage.endDate}
                error={errors?.endDate?.message}
                onChange={(event) => updateStage(index, { endDate: event.currentTarget.value })}
              />
              {showAmounts ? (
                <TextInput
                  label="Сумма, ₽"
                  inputMode="decimal"
                  required
                  value={stage.fixedAmount}
                  error={errors?.fixedAmount?.message}
                  onChange={(event) =>
                    updateStage(index, { fixedAmount: event.currentTarget.value })
                  }
                />
              ) : null}
              <Button
                variant="subtle"
                color="red"
                mt={24}
                aria-label={`Удалить этап ${index + 1}`}
                onClick={() => removeStage(index)}
              >
                Удалить
              </Button>
            </Group>
          );
        })}
        <Group wrap="wrap">
          <Button variant="light" onClick={addStage}>
            Добавить этап
          </Button>
        </Group>

        {startDate.length === 10 ? (
          <Stack gap="xs">
            <Text size="sm" fw={500}>
              Автоматическая разбивка
            </Text>
            <Group align="flex-end" wrap="wrap">
              <Select
                label="Период"
                data={[
                  { value: 'weekly', label: 'Еженедельно' },
                  { value: 'monthly', label: 'Ежемесячно' },
                ]}
                value={frequency}
                allowDeselect={false}
                onChange={(value) => {
                  if (value === 'weekly' || value === 'monthly') {
                    setFrequency(value);
                  }
                }}
              />
              <Button
                variant="default"
                loading={previewMutation.isPending}
                onClick={() => previewMutation.mutate()}
              >
                Показать разбивку
              </Button>
            </Group>
            {previewMutation.isError ? (
              <Text size="sm" c="red">
                Не удалось построить разбивку. Проверьте даты сбора и попробуйте ещё раз.
              </Text>
            ) : null}
            {preview ? (
              <Alert color="blue" title="Предлагаемая разбивка">
                <Stack gap={4}>
                  {preview.map((stage, index) => (
                    <Text size="sm" key={stage.endDate}>
                      Этап {index + 1}: до {formatCalendarDate(stage.endDate)}
                      {stage.fixedAmountMinor !== undefined
                        ? ` — ${formatMoneyInput(stage.fixedAmountMinor)} ₽`
                        : ''}
                    </Text>
                  ))}
                  <Group mt="xs">
                    <Button size="xs" onClick={applyPreview}>
                      Применить разбивку
                    </Button>
                    <Button size="xs" variant="subtle" onClick={() => setPreview(null)}>
                      Скрыть
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Fieldset>
  );
}
