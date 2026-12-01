import { Button, Center, Container, Loader, Stack, Text, Title } from '@mantine/core';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';

import { useCurrentSession } from '../entities/session';
import { isApiProblemError } from '../shared/api';
import { ErrorAlert } from '../shared/ui';

export function FullPageLoader({ label }: { label: string }) {
  return (
    <Center mih="100vh">
      <Loader aria-label={label} />
    </Center>
  );
}

export function RequireAuth() {
  const location = useLocation();
  const sessionQuery = useCurrentSession();

  if (sessionQuery.isPending) {
    return <FullPageLoader label="Проверяем сессию" />;
  }

  if (sessionQuery.isError) {
    if (isApiProblemError(sessionQuery.error, 'unauthenticated')) {
      return (
        <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
      );
    }

    return (
      <Container size="sm" py="xl">
        <Stack>
          <ErrorAlert
            title="Не удалось проверить сессию"
            message="Проверьте соединение и попробуйте ещё раз."
          />
          <Button onClick={() => void sessionQuery.refetch()}>Повторить</Button>
        </Stack>
      </Container>
    );
  }

  return <Outlet />;
}

export function PublicOnly() {
  const sessionQuery = useCurrentSession();

  if (sessionQuery.isPending) {
    return <FullPageLoader label="Проверяем сессию" />;
  }

  if (sessionQuery.data) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}

export function NotFoundPage() {
  return (
    <Container size="sm" py="xl">
      <Stack>
        <Title order={1}>Страница не найдена</Title>
        <Text c="dimmed">Проверьте адрес или вернитесь на главную.</Text>
        <Button component={Link} to="/">
          На главную
        </Button>
      </Stack>
    </Container>
  );
}
