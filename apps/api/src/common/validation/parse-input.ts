import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

export function parseInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input);

  if (!result.success) {
    throw new BadRequestException({
      code: 'validation_failed',
      message: 'Request validation failed',
    });
  }

  return result.data;
}
