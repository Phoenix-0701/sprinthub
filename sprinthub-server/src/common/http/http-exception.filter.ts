import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    this.reply(exception, res);
  }

  reply(exception: unknown, res: Response) {
    if (res.headersSent) return;
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let businessCode: string | undefined;
    let pendingWaves: unknown;
    let candidates: unknown;
    let message: string | string[] = 'Internal server error';
    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const payload = exception.getResponse();
      if (
        typeof payload === 'object' &&
        'code' in payload &&
        typeof payload.code === 'string' &&
        /^[A-Z0-9_]+$/.test(payload.code)
      )
        businessCode = payload.code;
      if (
        businessCode === 'DISTANCE_HAS_WAITING_WAVES' &&
        typeof payload === 'object' &&
        'pendingWaves' in payload &&
        Array.isArray(payload.pendingWaves)
      )
        pendingWaves = payload.pendingWaves;
      if (
        status === 409 &&
        businessCode === 'START_SELECTION_REQUIRED' &&
        typeof payload === 'object' &&
        'candidates' in payload &&
        Array.isArray(payload.candidates)
      )
        candidates = payload.candidates;
      const candidate =
        typeof payload === 'string'
          ? payload
          : (payload as { message?: unknown }).message;
      message =
        typeof candidate === 'string' ||
        (Array.isArray(candidate) &&
          candidate.every((v) => typeof v === 'string'))
          ? candidate
          : exception.message;
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'type' in exception
    ) {
      // Express body-parser errors are not Nest HttpExceptions.
      if (exception.type === 'entity.parse.failed') {
        status = 400;
        message = 'Malformed JSON body';
      }
      if (exception.type === 'entity.too.large') {
        status = 413;
        message = 'Request body too large';
      }
    }
    const requestId =
      typeof res.locals.requestId === 'string'
        ? res.locals.requestId
        : randomUUID();
    const certState =
      status === 503 &&
      ['CERT_PENDING', 'CERT_PROCESSING', 'CERT_RETRY_WAIT'].includes(
        businessCode ?? '',
      );
    if (status >= 500 && !certState) {
      message =
        status === 503 ? 'Service unavailable' : 'Internal server error';
      // Exception messages/stacks can contain DB credentials or tokens.
      this.logger.error({
        requestId,
        statusCode: status,
        errorType: exception instanceof Error ? exception.name : 'UnknownError',
      });
    }
    res.status(status).json({
      statusCode: status,
      code:
        (status < 500 || certState) && businessCode
          ? businessCode
          : (HttpStatus[status] ?? 'HTTP_ERROR'),
      message,
      ...(pendingWaves ? { pendingWaves } : {}),
      ...(candidates ? { candidates } : {}),
      ...(status === 410 && businessCode === 'CERTIFICATE_REVOKED_NOT_ELIGIBLE'
        ? { replacedByCertificateId: null }
        : {}),
      requestId,
      timestamp: new Date().toISOString(),
    });
  }
}
