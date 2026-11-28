import {
  type ArgumentsHost,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
}

const statusTitles = new Map<number, string>([
  [HttpStatus.BAD_REQUEST, 'Bad Request'],
  [HttpStatus.UNAUTHORIZED, 'Unauthorized'],
  [HttpStatus.FORBIDDEN, 'Forbidden'],
  [HttpStatus.NOT_FOUND, 'Not Found'],
  [HttpStatus.CONFLICT, 'Conflict'],
  [HttpStatus.PAYLOAD_TOO_LARGE, 'Payload Too Large'],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'Unsupported Media Type'],
  [HttpStatus.TOO_MANY_REQUESTS, 'Too Many Requests'],
  [HttpStatus.INTERNAL_SERVER_ERROR, 'Internal Server Error'],
  [HttpStatus.SERVICE_UNAVAILABLE, 'Service Unavailable'],
]);

const statusCodes = new Map<number, string>([
  [HttpStatus.BAD_REQUEST, 'validation_failed'],
  [HttpStatus.UNAUTHORIZED, 'unauthenticated'],
  [HttpStatus.FORBIDDEN, 'forbidden'],
  [HttpStatus.NOT_FOUND, 'not_found'],
  [HttpStatus.CONFLICT, 'conflict'],
  [HttpStatus.PAYLOAD_TOO_LARGE, 'payload_too_large'],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'unsupported_media_type'],
  [HttpStatus.TOO_MANY_REQUESTS, 'rate_limited'],
  [HttpStatus.SERVICE_UNAVAILABLE, 'service_unavailable'],
]);

export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<FastifyReply>();

    const problem =
      exception instanceof HttpException
        ? this.fromHttpException(exception)
        : {
            type: 'urn:problem:internal_error',
            title: 'Internal Server Error',
            status: HttpStatus.INTERNAL_SERVER_ERROR,
            code: 'internal_error',
          };

    response
      .status(problem.status)
      .header('content-type', 'application/problem+json')
      .send(problem);
  }

  private fromHttpException(exception: HttpException): ProblemDetails {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const bodyRecord =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const bodyCode = bodyRecord.code;
    const bodyMessage = bodyRecord.message;
    const code =
      typeof bodyCode === 'string' ? bodyCode : (statusCodes.get(status) ?? 'internal_error');
    const canExposeDetail = status < 500 || status === HttpStatus.SERVICE_UNAVAILABLE;
    const detail =
      typeof bodyMessage === 'string' && canExposeDetail
        ? bodyMessage
        : typeof body === 'string' && canExposeDetail
          ? body
          : undefined;

    const problem: ProblemDetails = {
      type: `urn:problem:${code}`,
      title: statusTitles.get(status) ?? 'Internal Server Error',
      status,
      code,
    };

    if (detail) {
      problem.detail = detail;
    }

    return problem;
  }
}
