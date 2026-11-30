import type { Session, User } from '../generated/prisma/client.js';

export const SESSION_COOKIE_NAME = 'pay_tracker_session';
export const SESSION_IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000;

export interface AuthContext {
  user: User;
  session: Session;
  sessionToken: string;
  csrfToken: string;
}

export interface RequestMetadata {
  ipAddress?: string;
  userAgent?: string;
}
