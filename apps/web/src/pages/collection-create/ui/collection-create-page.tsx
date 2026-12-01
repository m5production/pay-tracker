import { Anchor, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';

import { useCurrentSession } from '../../../entities/session';
import { CollectionForm } from '../../../features/collection/upsert';
import { ErrorAlert } from '../../../shared/ui';

export function CollectionCreatePage() {
  const sessionQuery = useCurrentSession();
  const role = sessionQuery.data?.user.role;

  if (role !== 'moderator' && role !== 'admin') {
    return (
      <Stack>
        <Anchor component={Link} to="/" size="sm">
          ← Все сборы
        </Anchor>
        <ErrorAlert message="Создавать сборы могут только модераторы и администраторы." />
      </Stack>
    );
  }

  return (
    <Stack>
      <Anchor component={Link} to="/" size="sm">
        ← Все сборы
      </Anchor>
      <div>
        <Title order={1}>Новый сбор</Title>
        <Text c="dimmed" mt="xs">
          Сбор создаётся черновиком, участниками станут все активные пользователи.
        </Text>
      </div>
      <CollectionForm mode="create" />
    </Stack>
  );
}
