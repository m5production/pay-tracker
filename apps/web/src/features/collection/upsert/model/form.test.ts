import { describe, expect, it } from 'vitest';

import { testCollection, testStage } from '../../../../shared/test';
import {
  collectionStarted,
  createCollectionFormSchema,
  defaultFormValues,
  formValuesFromCollection,
  newStageKey,
  toCreateRequest,
  toUpdateRequest,
} from './form';

function validRegularValues() {
  return {
    ...defaultFormValues(),
    title: 'Подарок',
    goal: 'Цель',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    fixedAmount: '500',
  };
}

function validStagedValues() {
  return {
    ...validRegularValues(),
    type: 'staged' as const,
    fixedAmount: '',
    stages: [
      { key: newStageKey(), endDate: '2026-03-15', fixedAmount: '300' },
      { key: newStageKey(), endDate: '2026-03-31', fixedAmount: '200,50' },
    ],
  };
}

function schemaErrors(values: unknown, locked = false): Record<string, unknown> {
  const result = createCollectionFormSchema({ locked }).safeParse(values);
  if (result.success) {
    return {};
  }
  const flat: Record<string, unknown> = {};
  for (const issue of result.error.issues) {
    flat[issue.path.join('.')] = issue.message;
  }
  return flat;
}

describe('collection form schema', () => {
  it('accepts a valid regular fixed collection', () => {
    expect(schemaErrors(validRegularValues())).toEqual({});
  });

  it('requires endDate not before startDate', () => {
    const errors = schemaErrors({ ...validRegularValues(), endDate: '2026-02-28' });
    expect(errors.endDate).toBe('Дата окончания не может быть раньше даты начала');
  });

  it('requires at least one payment method', () => {
    const errors = schemaErrors({ ...validRegularValues(), bankTransfer: false, cash: false });
    expect(errors.bankTransfer).toBe('Выберите хотя бы один способ оплаты');
  });

  it('validates money input in rubles', () => {
    expect(schemaErrors({ ...validRegularValues(), fixedAmount: 'abc' }).fixedAmount).toContain(
      'Укажите сумму',
    );
    expect(schemaErrors({ ...validRegularValues(), fixedAmount: '0' }).fixedAmount).toBeDefined();
    expect(schemaErrors({ ...validRegularValues(), fixedAmount: '500,50' })).toEqual({});
  });

  it('accepts a valid staged collection', () => {
    expect(schemaErrors(validStagedValues())).toEqual({});
  });

  it('requires at least two stages', () => {
    const errors = schemaErrors({
      ...validStagedValues(),
      stages: validStagedValues().stages.slice(0, 1),
    });
    expect(errors.stages).toBe('Многоэтапный сбор состоит минимум из двух этапов');
  });

  it('rejects overlapping or out-of-order stage boundaries', () => {
    const values = validStagedValues();
    values.stages = [
      { key: newStageKey(), endDate: '2026-03-20', fixedAmount: '300' },
      { key: newStageKey(), endDate: '2026-03-20', fixedAmount: '300' },
      { key: newStageKey(), endDate: '2026-03-31', fixedAmount: '300' },
    ];
    expect(schemaErrors(values)['stages.1.endDate']).toBe(
      'Этапы должны идти друг за другом без пересечений',
    );
  });

  it('requires the last stage to end on the collection end date', () => {
    const values = validStagedValues();
    values.stages[1] = { ...values.stages[1], endDate: '2026-03-30' } as never;
    expect(schemaErrors(values)['stages.1.endDate']).toBe(
      'Последний этап должен заканчиваться в дату окончания сбора',
    );
  });

  it('rejects first stage ending before collection start', () => {
    const values = validStagedValues();
    values.stages[0] = { ...values.stages[0], endDate: '2026-02-28' } as never;
    expect(schemaErrors(values)['stages.0.endDate']).toBe(
      'Первый этап не может закончиться раньше даты начала сбора',
    );
  });

  it('after start forbids moving endDate earlier', () => {
    const errors = schemaErrors({ ...validRegularValues(), endDate: '2026-03-20' }, true);
    expect(errors.endDate).toBeUndefined();
    const schema = createCollectionFormSchema({ locked: true, originalEndDate: '2026-03-31' });
    const result = schema.safeParse({ ...validRegularValues(), endDate: '2026-03-20' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        'После начала сбора дату окончания можно только перенести на более позднюю',
      );
    }
  });
});

describe('collectionStarted', () => {
  it('compares start date with current UTC calendar date', () => {
    expect(collectionStarted('2026-03-01', '2026-03-01')).toBe(true);
    expect(collectionStarted('2026-03-02', '2026-03-01')).toBe(false);
  });
});

describe('toCreateRequest', () => {
  it('converts rubles to minor units and includes stages only for staged', () => {
    const request = toCreateRequest(validRegularValues());
    expect(request.fixedAmountMinor).toBe(50000);
    expect(request.stages).toBeUndefined();
    expect(request.paymentMethods).toEqual(['bank_transfer']);

    const staged = toCreateRequest(validStagedValues());
    expect(staged.fixedAmountMinor).toBeUndefined();
    expect(staged.stages).toEqual([
      { endDate: '2026-03-15', fixedAmountMinor: 30000 },
      { endDate: '2026-03-31', fixedAmountMinor: 20050 },
    ]);
  });
});

describe('toUpdateRequest', () => {
  it('sends only changed fields before start', () => {
    const original = testCollection();
    const values = formValuesFromCollection(original);
    expect(toUpdateRequest(values, original, false)).toEqual({});

    const changed = { ...values, title: 'Новое название', endDate: '2026-04-15' };
    expect(toUpdateRequest(changed, original, false)).toEqual({
      title: 'Новое название',
      endDate: '2026-04-15',
    });
  });

  it('excludes locked fields after start even if changed', () => {
    const original = testCollection();
    const values = {
      ...formValuesFromCollection(original),
      startDate: '2026-03-05',
      amountType: 'free' as const,
      fixedAmount: '900',
      endDate: '2026-04-30',
      title: 'Новое название',
    };
    expect(toUpdateRequest(values, original, true)).toEqual({
      title: 'Новое название',
      endDate: '2026-04-30',
    });
  });

  it('includes wholesale stages for staged collections before start', () => {
    const original = testCollection({
      type: 'staged',
      fixedAmountMinor: null,
      stages: [
        testStage({ endDate: '2026-03-15', sequence: 1 }),
        testStage({
          id: '66666666-6666-4666-8666-666666666666',
          endDate: '2026-03-31',
          sequence: 2,
          startDate: '2026-03-16',
        }),
      ],
    });
    const values = formValuesFromCollection(original);
    values.stages[0] = { ...values.stages[0], fixedAmount: '400' } as never;
    const request = toUpdateRequest(values, original, false);
    expect(request.stages).toEqual([
      { endDate: '2026-03-15', fixedAmountMinor: 40000 },
      { endDate: '2026-03-31', fixedAmountMinor: 50000 },
    ]);
  });

  it('never includes stages after start', () => {
    const original = testCollection({
      type: 'staged',
      fixedAmountMinor: null,
      stages: [testStage(), testStage({ sequence: 2, startDate: '2026-03-16' })],
    });
    const values = formValuesFromCollection(original);
    values.stages[0] = { ...values.stages[0], endDate: '2026-03-20' } as never;
    expect(toUpdateRequest(values, original, true).stages).toBeUndefined();
  });
});
