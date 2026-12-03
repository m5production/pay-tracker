import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

export function unauthenticated(): never {
  throw new UnauthorizedException({ code: 'unauthenticated', message: 'Authentication required' });
}

export function forbidden(): never {
  throw new ForbiddenException({ code: 'forbidden', message: 'Access denied' });
}

export function invalidCsrfToken(): never {
  throw new ForbiddenException({ code: 'csrf_token_invalid', message: 'Invalid CSRF token' });
}

export function notFound(): never {
  throw new NotFoundException({ code: 'not_found', message: 'Resource not found' });
}

export function conflict(
  message = 'The requested operation conflicts with the current state',
): never {
  throw new ConflictException({ code: 'conflict', message });
}

export function duplicateActiveContribution(
  message = 'An active contribution already exists for this member and stage',
): never {
  throw new ConflictException({ code: 'duplicate_active_contribution', message });
}

export function lastAdminRequired(message = 'The last active admin must be preserved'): never {
  throw new ConflictException({ code: 'last_admin_required', message });
}

export function emailAlreadyUsed(message = 'Email is already used'): never {
  throw new ConflictException({ code: 'email_already_used', message });
}

export function memberHasActiveContribution(
  message = 'Member has an active contribution for this operation',
): never {
  throw new ConflictException({ code: 'member_has_active_contribution', message });
}

export function memberAlreadyExists(
  message = 'User is already a member of this collection',
): never {
  throw new ConflictException({ code: 'member_already_exists', message });
}

export function invalidStateTransition(message = 'Invalid state transition'): never {
  throw new ConflictException({ code: 'invalid_state_transition', message });
}

export function payloadTooLarge(message = 'Payload too large'): never {
  throw new HttpException({ code: 'payload_too_large', message }, HttpStatus.PAYLOAD_TOO_LARGE);
}

export function unsupportedMediaType(message = 'Unsupported media type'): never {
  throw new HttpException(
    { code: 'unsupported_media_type', message },
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  );
}

export function rateLimited(message = 'Too many attempts'): never {
  throw new HttpException({ code: 'rate_limited', message }, HttpStatus.TOO_MANY_REQUESTS);
}
