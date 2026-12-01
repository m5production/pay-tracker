import { PasswordInput, type PasswordInputProps } from '@mantine/core';

export function AppPasswordInput({
  visibilityToggleButtonProps,
  visibilityToggleFocusable = true,
  ...props
}: PasswordInputProps) {
  return (
    <PasswordInput
      {...props}
      visibilityToggleFocusable={visibilityToggleFocusable}
      visibilityToggleButtonProps={{
        'aria-label': 'Показать или скрыть пароль',
        ...visibilityToggleButtonProps,
      }}
    />
  );
}
