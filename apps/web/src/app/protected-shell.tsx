import { Anchor, Box, Container, Group, Text } from '@mantine/core';
import { Link, Outlet } from 'react-router-dom';

import { useCurrentSession } from '../entities/session';
import { LogoutButton } from '../features/auth/logout';

export function ProtectedShell() {
  const sessionQuery = useCurrentSession();

  return (
    <Box mih="100vh">
      <Box
        component="header"
        py="sm"
        style={{ borderBottom: '1px solid var(--mantine-color-gray-3)' }}
      >
        <Container size="lg">
          <Group justify="space-between" wrap="nowrap">
            <Anchor component={Link} to="/" fw={700} c="inherit">
              Pay Tracker
            </Anchor>
            <Group gap="sm" wrap="nowrap">
              {sessionQuery.data ? (
                <Text size="sm" c="dimmed" visibleFrom="xs">
                  {sessionQuery.data.user.email}
                </Text>
              ) : null}
              <Anchor component={Link} to="/profile" size="sm">
                Профиль
              </Anchor>
              <LogoutButton />
            </Group>
          </Group>
        </Container>
      </Box>
      <Container size="lg" py="xl">
        <Outlet />
      </Container>
    </Box>
  );
}
