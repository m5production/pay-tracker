export const auditEventLabels: Record<string, string> = {
  'auth.login_succeeded': 'Успешный вход',
  'auth.login_failed': 'Неудачная попытка входа',
  'auth.login_locked': 'Временная блокировка входа',
  'auth.logout': 'Выход',
  'auth.password_reset_requested': 'Запрос сброса пароля',
  'auth.password_reset_completed': 'Успешный сброс пароля',
  'auth.password_changed': 'Смена пароля в профиле',
  'user.bootstrap_created': 'Создан первый администратор',
  'user.invitation_sent': 'Отправлено приглашение',
  'user.invitation_resent': 'Приглашение отправлено повторно',
  'user.invitation_revoked': 'Приглашение отозвано',
  'user.invitation_accepted': 'Активация учётной записи по приглашению',
  'user.profile_changed': 'Изменение профиля',
  'user.role_changed': 'Изменение роли',
  'user.deleted': 'Пользователь удалён',
  'user.restored': 'Пользователь восстановлен',
  'collection.draft_created': 'Создан черновик сбора',
  'collection.updated': 'Изменение параметров сбора',
  'collection.stage_added': 'Добавлен этап',
  'collection.stage_updated': 'Изменён этап',
  'collection.stage_deleted': 'Удалён этап',
  'collection.published': 'Сбор опубликован',
  'collection.completed': 'Сбор завершён',
  'collection.cancelled': 'Сбор отменён',
  'collection.member_added': 'Участник добавлен в сбор',
  'collection.member_removed': 'Участник исключён из сбора',
  'collection.member_restored': 'Участник возвращён в сбор',
  'collection.member_start_stage_changed': 'Изменён первый этап участия',
  'collection.member_removal_refused': 'Отказ в исключении участника',
  'contribution.claimed_by_participant': 'Участник заявил об оплате',
  'contribution.created_by_moderator': 'Отметка об оплате создана модератором',
  'contribution.confirmed': 'Взнос подтверждён',
  'contribution.rejected': 'Взнос отклонён',
  'contribution.claim_revoked_by_participant': 'Участник отозвал заявку',
  'contribution.mark_revoked_by_moderator': 'Отметка об оплате снята',
  'contribution.note_added': 'Комментарий добавлен',
  'contribution.note_updated': 'Комментарий изменён',
  'contribution.note_deleted': 'Комментарий удалён',
  'receipt.temporary_uploaded': 'Временная загрузка файла',
  'receipt.uploaded': 'Загружен подтверждающий файл',
  'receipt.replaced': 'Подтверждающий файл заменён',
};

export const auditObjectLabels: Record<string, string> = {
  user: 'Пользователь',
  session: 'Сессия',
  invitation: 'Приглашение',
  collection: 'Сбор',
  stage: 'Этап',
  member: 'Участник',
  contribution: 'Взнос',
  receipt: 'Файл',
  note: 'Комментарий',
};

export function auditEventLabel(eventType: string): string {
  return auditEventLabels[eventType] ?? eventType;
}

const SENSITIVE_KEY_PATTERN = /password|hash|token|secret/i;

export function formatAuditDiff(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string {
  const parts: string[] = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    const beforeValue = before?.[key];
    const afterValue = after?.[key];
    if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue;
    if (beforeValue !== undefined && afterValue !== undefined) {
      parts.push(`${key}: ${formatValue(beforeValue)} → ${formatValue(afterValue)}`);
    } else if (afterValue !== undefined) {
      parts.push(`${key}: ${formatValue(afterValue)}`);
    } else {
      parts.push(`${key}: было ${formatValue(beforeValue)}`);
    }
  }
  return parts.join('; ');
}

function formatValue(value: unknown): string {
  if (value === null) return '—';
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 60)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}
