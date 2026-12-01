import { Badge } from '@mantine/core';
import type { CollectionStatus } from '@pay-tracker/contracts';

import { collectionStatusLabels } from '../model/labels';

const statusColors: Record<CollectionStatus, string> = {
  draft: 'gray',
  active: 'green',
  completed: 'blue',
  cancelled: 'red',
};

export function CollectionStatusBadge({ status }: { status: CollectionStatus }) {
  return (
    <Badge color={statusColors[status]} variant="light">
      {collectionStatusLabels[status]}
    </Badge>
  );
}
