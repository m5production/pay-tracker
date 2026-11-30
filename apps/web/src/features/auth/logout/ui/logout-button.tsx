import { Button, Text } from '@mantine/core';
import { logout } from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { clearSessionState, recoverSessionStateAfterAuthError } from '../../../../entities/session';
import { isApiProblemError, unwrapApiResult } from '../../../../shared/api';

export function LogoutButton() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const logoutMutation = useMutation({
    mutationFn: async () => unwrapApiResult(await logout()),
    onSuccess: () => {
      clearSessionState(queryClient);
      queryClient.clear();
      navigate('/login', { replace: true });
    },
    onError: (error) => {
      recoverSessionStateAfterAuthError(queryClient, error);
    },
  });

  return (
    <>
      {logoutMutation.isError && !isApiProblemError(logoutMutation.error, 'unauthenticated') ? (
        <Text c="red" size="xs">
          Не удалось выйти
        </Text>
      ) : null}
      <Button
        variant="subtle"
        loading={logoutMutation.isPending}
        onClick={() => logoutMutation.mutate()}
      >
        Выйти
      </Button>
    </>
  );
}
