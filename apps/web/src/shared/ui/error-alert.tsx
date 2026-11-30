import { Alert, Text } from '@mantine/core';

type ErrorAlertProps = {
  title?: string;
  message: string;
};

export function ErrorAlert({ title = 'Ошибка', message }: ErrorAlertProps) {
  return (
    <Alert color="red" title={title}>
      <Text size="sm">{message}</Text>
    </Alert>
  );
}
