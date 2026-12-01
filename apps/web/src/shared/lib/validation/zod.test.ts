import { describe, expect, it } from 'vitest';

import { newPasswordSchema, z } from './zod';

describe('Russian zod validation', () => {
  it('uses Russian messages for constraints without custom copy', () => {
    const result = z.string().max(1).safeParse('ab');

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/[А-Яа-я]/);
  });

  it('centralizes new password constraints with Russian messages', () => {
    expect(newPasswordSchema.safeParse('short').success).toBe(false);
    expect(newPasswordSchema.safeParse('a'.repeat(257)).error?.issues[0]?.message).toBe(
      'Пароль слишком длинный',
    );
  });
});
