import type { User } from '../generated/prisma/client.js';

export function serializeUser(user: User) {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    deletedAt: user.deletedAt,
    deletedByUserId: user.deletedByUserId,
  };
}
