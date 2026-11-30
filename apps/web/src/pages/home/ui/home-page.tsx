import { Card, Stack, Text, Title } from '@mantine/core';

import { useCurrentSession } from '../../../entities/session';

export function HomePage() {
  const sessionQuery = useCurrentSession();

  return (
    <Stack>
      <div>
        <Title order={1}>Сборы</Title>
        <Text c="dimmed" mt="xs">
          Раздел списка сборов будет реализован на следующем подэтапе.
        </Text>
      </div>
      {sessionQuery.data ? (
        <Card withBorder radius="md" padding="lg">
          <Text>
            Вы вошли как {sessionQuery.data.user.displayName} ({sessionQuery.data.user.email}).
          </Text>
        </Card>
      ) : null}
    </Stack>
  );
}
