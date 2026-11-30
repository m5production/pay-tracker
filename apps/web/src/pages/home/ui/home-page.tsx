import {
  Alert,
  Badge,
  Card,
  Center,
  Container,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import { fetchCurrentSession, isApiProblemError, sessionQueryKeys } from '../../../shared/api';
import { formatLocalDateTime } from '../../../shared/lib/dates';

const roleLabels = {
  admin: 'администратор',
  moderator: 'модератор',
  user: 'пользователь',
} as const;

export function HomePage() {
  const sessionQuery = useQuery({
    queryKey: sessionQueryKeys.current,
    queryFn: fetchCurrentSession,
  });

  return (
    <Container size="sm" py="xl">
      <Stack gap="lg">
        <div>
          <Title order={1}>Pay Tracker</Title>
          <Text c="dimmed" mt="xs">
            Учёт коллективных сборов
          </Text>
        </div>

        <Card withBorder radius="md" padding="lg">
          {sessionQuery.isPending ? (
            <Center py="xl">
              <Loader aria-label="Проверяем сессию" />
            </Center>
          ) : null}

          {sessionQuery.isError ? (
            isApiProblemError(sessionQuery.error, 'unauthenticated') ? (
              <Stack gap="xs">
                <Title order={2} size="h3">
                  Сессия не активна
                </Title>
                <Text c="dimmed">
                  API доступен. Вход и регистрация по приглашению будут реализованы на подэтапе
                  11.2.
                </Text>
              </Stack>
            ) : (
              <Alert color="red" title="Не удалось проверить сессию">
                <Text size="sm">{sessionQuery.error.message}</Text>
              </Alert>
            )
          ) : null}

          {sessionQuery.data ? (
            <Stack gap="sm">
              <Group justify="space-between" align="flex-start">
                <div>
                  <Title order={2} size="h3">
                    {sessionQuery.data.user.displayName}
                  </Title>
                  <Text c="dimmed" size="sm">
                    {sessionQuery.data.user.email}
                  </Text>
                </div>
                <Badge variant="light">{roleLabels[sessionQuery.data.user.role]}</Badge>
              </Group>
              <Text size="sm">
                Сессия действует до {formatLocalDateTime(sessionQuery.data.expiresAt)}.
              </Text>
            </Stack>
          ) : null}
        </Card>
      </Stack>
    </Container>
  );
}
