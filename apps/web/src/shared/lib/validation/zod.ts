import { z } from 'zod';

z.config(z.locales.ru());

export function requiredPasswordSchema(requiredMessage = 'Введите пароль') {
  return z.string().min(1, requiredMessage).max(256, 'Пароль слишком длинный');
}

export const newPasswordSchema = z
  .string()
  .min(8, 'Пароль должен содержать минимум 8 символов')
  .max(256, 'Пароль слишком длинный');

export { z };
