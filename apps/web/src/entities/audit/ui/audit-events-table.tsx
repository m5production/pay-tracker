import { Table, Text } from '@mantine/core';
import type { AuditEvent } from '@pay-tracker/contracts';

import { formatLocalTimestamp } from '../../../shared/lib/dates';
import { auditEventLabel, auditObjectLabels, formatAuditDiff } from '../model/labels';

export function AuditEventsTable({
  events,
  actorNames,
}: {
  events: AuditEvent[];
  actorNames?: Map<string, string>;
}) {
  return (
    <Table>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Дата и время</Table.Th>
          <Table.Th>Автор</Table.Th>
          <Table.Th>Событие</Table.Th>
          <Table.Th>Объект</Table.Th>
          <Table.Th>Изменения</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {events.map((event) => {
          const diff = formatAuditDiff(event.before, event.after);
          return (
            <Table.Tr key={event.id}>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>
                {formatLocalTimestamp(event.occurredAt)}
              </Table.Td>
              <Table.Td>
                {event.actorType === 'system'
                  ? 'Система'
                  : event.actorUserId
                    ? (actorNames?.get(event.actorUserId) ?? 'Пользователь')
                    : 'Пользователь'}
              </Table.Td>
              <Table.Td>{auditEventLabel(event.eventType)}</Table.Td>
              <Table.Td>{auditObjectLabels[event.objectType] ?? event.objectType}</Table.Td>
              <Table.Td>
                <Text size="sm" style={{ maxWidth: 420, whiteSpace: 'pre-wrap' }}>
                  {diff || '—'}
                </Text>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}
