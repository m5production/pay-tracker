import type {
  CollectionCreateRequest,
  CollectionDetails,
  CollectionUpdateRequest,
  PaymentMethod,
  StageInput,
} from '@pay-tracker/contracts';

import {
  currentUtcCalendarDate,
  parseCalendarDate,
  shiftCalendarDate,
} from '../../../../shared/lib/dates';
import { formatMoneyInput, parseMoneyToMinor } from '../../../../shared/lib/money';
import { z } from '../../../../shared/lib/validation';

export type StageFormValues = {
  key: string;
  endDate: string;
  fixedAmount: string;
};

export function newStageKey(): string {
  return `stage-${crypto.randomUUID()}`;
}

export type CollectionFormValues = {
  title: string;
  goal: string;
  description: string;
  startDate: string;
  endDate: string;
  type: 'regular' | 'staged';
  amountType: 'fixed' | 'free';
  fixedAmount: string;
  bankTransfer: boolean;
  cash: boolean;
  requireReceipt: boolean;
  access: 'open' | 'closed';
  visibilityMembers: boolean;
  visibilityAmounts: boolean;
  visibilityComments: boolean;
  stages: StageFormValues[];
};

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, 'Укажите дату')
  .refine((value) => parseCalendarDate(value) !== null, 'Укажите корректную дату');

export function collectionStarted(startDate: string, today = currentUtcCalendarDate()): boolean {
  return calendarDate.safeParse(startDate).success && startDate <= today;
}

export const moneySchema = z
  .string()
  .trim()
  .min(1, 'Укажите сумму')
  .refine((value) => {
    const minor = parseMoneyToMinor(value);
    return minor !== null && minor >= 1;
  }, 'Укажите сумму в рублях, например 500 или 500,50');

export function createCollectionFormSchema(options: { originalEndDate?: string; locked: boolean }) {
  return z
    .object({
      title: z
        .string()
        .trim()
        .min(1, 'Введите название сбора')
        .max(200, 'Название слишком длинное'),
      goal: z.string().trim().min(1, 'Введите цель сбора').max(500, 'Цель слишком длинная'),
      description: z.string().max(10000, 'Описание слишком длинное'),
      startDate: calendarDate,
      endDate: calendarDate,
      type: z.enum(['regular', 'staged']),
      amountType: z.enum(['fixed', 'free']),
      fixedAmount: z.string(),
      bankTransfer: z.boolean(),
      cash: z.boolean(),
      requireReceipt: z.boolean(),
      access: z.enum(['open', 'closed']),
      visibilityMembers: z.boolean(),
      visibilityAmounts: z.boolean(),
      visibilityComments: z.boolean(),
      stages: z.array(z.object({ key: z.string(), endDate: z.string(), fixedAmount: z.string() })),
    })
    .superRefine((values, ctx) => {
      if (values.endDate < values.startDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['endDate'],
          message: 'Дата окончания не может быть раньше даты начала',
        });
      }
      if (options.locked && options.originalEndDate && values.endDate < options.originalEndDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['endDate'],
          message: 'После начала сбора дату окончания можно только перенести на более позднюю',
        });
      }
      if (!values.bankTransfer && !values.cash) {
        ctx.addIssue({
          code: 'custom',
          path: ['bankTransfer'],
          message: 'Выберите хотя бы один способ оплаты',
        });
      }
      if (values.type === 'regular' && values.amountType === 'fixed') {
        const result = moneySchema.safeParse(values.fixedAmount);
        if (!result.success) {
          ctx.addIssue({
            code: 'custom',
            path: ['fixedAmount'],
            message: result.error.issues[0]?.message ?? 'Укажите сумму',
          });
        }
      }
      if (values.type === 'staged') {
        validateStages(values, ctx);
      }
    });
}

function validateStages(
  values: { startDate: string; endDate: string; amountType: string; stages: StageFormValues[] },
  ctx: z.RefinementCtx,
): void {
  if (values.stages.length < 2) {
    ctx.addIssue({
      code: 'custom',
      path: ['stages'],
      message: 'Многоэтапный сбор состоит минимум из двух этапов',
    });
  }
  values.stages.forEach((stage, index) => {
    if (!calendarDate.safeParse(stage.endDate).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages', index, 'endDate'],
        message: 'Укажите дату окончания этапа',
      });
      return;
    }
    if (index === 0 && stage.endDate < values.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages', index, 'endDate'],
        message: 'Первый этап не может закончиться раньше даты начала сбора',
      });
    }
    const previousEndDate = index > 0 ? values.stages[index - 1]?.endDate : undefined;
    if (index > 0 && previousEndDate !== undefined && stage.endDate <= previousEndDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages', index, 'endDate'],
        message: 'Этапы должны идти друг за другом без пересечений',
      });
    }
    if (values.amountType === 'fixed') {
      const result = moneySchema.safeParse(stage.fixedAmount);
      if (!result.success) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'fixedAmount'],
          message: result.error.issues[0]?.message ?? 'Укажите сумму этапа',
        });
      }
    }
  });
  const lastStage = values.stages[values.stages.length - 1];
  if (
    values.stages.length >= 2 &&
    lastStage &&
    calendarDate.safeParse(lastStage.endDate).success &&
    lastStage.endDate !== values.endDate
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['stages', values.stages.length - 1, 'endDate'],
      message: 'Последний этап должен заканчиваться в дату окончания сбора',
    });
  }
}

export function paymentMethodsOf(
  values: Pick<CollectionFormValues, 'bankTransfer' | 'cash'>,
): PaymentMethod[] {
  return [
    ...(values.bankTransfer ? (['bank_transfer'] as const) : []),
    ...(values.cash ? (['cash'] as const) : []),
  ];
}

function visibilityOf(values: CollectionFormValues) {
  return {
    members: values.visibilityMembers,
    amounts: values.visibilityAmounts,
    comments: values.visibilityComments,
  };
}

function stagesToApi(stages: StageFormValues[], amountType: string): StageInput[] {
  return stages.map((stage) => ({
    endDate: stage.endDate,
    ...(amountType === 'fixed'
      ? { fixedAmountMinor: parseMoneyToMinor(stage.fixedAmount) ?? 0 }
      : {}),
  }));
}

export function toCreateRequest(values: CollectionFormValues): CollectionCreateRequest {
  return {
    title: values.title.trim(),
    goal: values.goal.trim(),
    description: values.description,
    startDate: values.startDate,
    endDate: values.endDate,
    type: values.type,
    amountType: values.amountType,
    ...(values.type === 'regular' && values.amountType === 'fixed'
      ? { fixedAmountMinor: parseMoneyToMinor(values.fixedAmount) ?? 0 }
      : {}),
    paymentMethods: paymentMethodsOf(values),
    requireReceipt: values.requireReceipt,
    access: values.access,
    visibility: visibilityOf(values),
    ...(values.type === 'staged' ? { stages: stagesToApi(values.stages, values.amountType) } : {}),
  };
}

function sameSet(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((item) => right.includes(item));
}

export function toUpdateRequest(
  values: CollectionFormValues,
  original: CollectionDetails,
  locked: boolean,
): CollectionUpdateRequest {
  const request: CollectionUpdateRequest = {};
  if (values.title.trim() !== original.title) request.title = values.title.trim();
  if (values.goal.trim() !== original.goal) request.goal = values.goal.trim();
  if (values.description !== original.description) request.description = values.description;
  if (values.endDate !== original.endDate) request.endDate = values.endDate;
  if (original.requireReceipt !== undefined && values.requireReceipt !== original.requireReceipt) {
    request.requireReceipt = values.requireReceipt;
  }
  if (original.access !== undefined && values.access !== original.access) {
    request.access = values.access;
  }
  if (original.visibility) {
    const visibility = visibilityOf(values);
    if (
      visibility.members !== original.visibility.members ||
      visibility.amounts !== original.visibility.amounts ||
      visibility.comments !== original.visibility.comments
    ) {
      request.visibility = visibility;
    }
  }
  const methods = paymentMethodsOf(values);
  if (!sameSet(methods, original.paymentMethods)) {
    request.paymentMethods = methods;
  }
  if (!locked) {
    if (values.startDate !== original.startDate) request.startDate = values.startDate;
    if (values.type !== original.type) request.type = values.type;
    if (values.amountType !== original.amountType) request.amountType = values.amountType;
    const fixedAmountMinor =
      values.type === 'regular' && values.amountType === 'fixed'
        ? (parseMoneyToMinor(values.fixedAmount) ?? null)
        : null;
    if (fixedAmountMinor !== original.fixedAmountMinor) {
      if (fixedAmountMinor !== null) request.fixedAmountMinor = fixedAmountMinor;
    }
    if (values.type === 'staged') {
      const originalStages = (original.stages ?? [])
        .filter((stage) => !stage.deletedAt)
        .map((stage) => ({
          endDate: stage.endDate,
          ...(stage.fixedAmountMinor !== null ? { fixedAmountMinor: stage.fixedAmountMinor } : {}),
        }));
      const nextStages = stagesToApi(values.stages, values.amountType);
      const changed =
        originalStages.length !== nextStages.length ||
        originalStages.some(
          (stage, index) =>
            stage.endDate !== nextStages[index]?.endDate ||
            (stage.fixedAmountMinor ?? null) !== (nextStages[index]?.fixedAmountMinor ?? null),
        );
      if (changed || values.type !== original.type) {
        request.stages = nextStages;
      }
    }
  }

  return request;
}

export function defaultFormValues(): CollectionFormValues {
  const start = currentUtcCalendarDate();
  return {
    title: '',
    goal: '',
    description: '',
    startDate: start,
    endDate: shiftCalendarDate(start, 30),
    type: 'regular',
    amountType: 'fixed',
    fixedAmount: '',
    bankTransfer: true,
    cash: false,
    requireReceipt: true,
    access: 'closed',
    visibilityMembers: true,
    visibilityAmounts: true,
    visibilityComments: true,
    stages: [],
  };
}

export function formValuesFromCollection(collection: CollectionDetails): CollectionFormValues {
  const fixedStages = (collection.stages ?? []).filter((stage) => !stage.deletedAt);
  return {
    title: collection.title,
    goal: collection.goal,
    description: collection.description,
    startDate: collection.startDate,
    endDate: collection.endDate,
    type: collection.type,
    amountType: collection.amountType,
    fixedAmount:
      collection.fixedAmountMinor !== null ? formatMoneyInput(collection.fixedAmountMinor) : '',
    bankTransfer: collection.paymentMethods.includes('bank_transfer'),
    cash: collection.paymentMethods.includes('cash'),
    requireReceipt: collection.requireReceipt ?? true,
    access: collection.access ?? 'closed',
    visibilityMembers: collection.visibility?.members ?? true,
    visibilityAmounts: collection.visibility?.amounts ?? true,
    visibilityComments: collection.visibility?.comments ?? true,
    stages: fixedStages.map((stage) => ({
      key: newStageKey(),
      endDate: stage.endDate,
      fixedAmount: stage.fixedAmountMinor !== null ? formatMoneyInput(stage.fixedAmountMinor) : '',
    })),
  };
}
