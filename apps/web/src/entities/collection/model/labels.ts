import type {
  CollectionAccess,
  CollectionAmountType,
  CollectionStatus,
  CollectionType,
  PaymentMethod,
} from '@pay-tracker/contracts';

export const collectionStatusLabels: Record<CollectionStatus, string> = {
  draft: 'Черновик',
  active: 'Активный',
  completed: 'Завершён',
  cancelled: 'Отменён',
};

export const collectionStatuses = Object.keys(collectionStatusLabels) as CollectionStatus[];

export const collectionTypeLabels: Record<CollectionType, string> = {
  regular: 'Обычный',
  staged: 'Многоэтапный',
};

export const collectionTypes = Object.keys(collectionTypeLabels) as CollectionType[];

export const amountTypeLabels: Record<CollectionAmountType, string> = {
  fixed: 'Фиксированная сумма',
  free: 'Свободная сумма',
};

export const amountTypes = Object.keys(amountTypeLabels) as CollectionAmountType[];

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  bank_transfer: 'Безналичный',
  cash: 'Наличные',
};

export const paymentMethods = Object.keys(paymentMethodLabels) as PaymentMethod[];

export const accessLabels: Record<CollectionAccess, string> = {
  open: 'Открытый',
  closed: 'Закрытый',
};

export const accessTypes = Object.keys(accessLabels) as CollectionAccess[];
