import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

interface XeroErrorResponse {
  success: false;
  code: string;
  message: string;
  guide: string;
  status: number;
  originalError?: unknown;
}

@Catch()
export class XeroExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(XeroExceptionFilter.name);
  private readonly debug = process.env.XERO_DEBUG?.trim() === 'true';

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json(exception.getResponse());
      return;
    }

    const mapped = this.mapXeroError(exception);
    this.logger.warn({ msg: 'xero_exception_caught', code: mapped.code, status: mapped.status });
    res.status(mapped.status).json(mapped);
  }

  private mapXeroError(err: unknown): XeroErrorResponse {
    const e = err as any;
    const status = e?.response?.status ?? e?.status ?? e?.httpStatus ?? 0;
    const message =
      e?.response?.data?.Detail ??
      e?.response?.data?.message ??
      e?.message ??
      'Xero integration error';

    if (status === 401 || /invalid_grant|unauthorized/i.test(message)) {
      return this.build('XERO_AUTH_FAILED', 'Xero authentication failed. Please reconnect.', 401, err);
    }
    if (status === 403 || /forbidden|insufficient scope/i.test(message)) {
      return this.build('XERO_FORBIDDEN', 'Insufficient Xero permissions. Re-authenticate with full scopes.', 403, err);
    }
    if (status === 429 || /rate limit|too many requests/i.test(message)) {
      return this.build('XERO_RATE_LIMIT', 'Xero rate limit reached. Please retry in a moment.', 429, err);
    }
    if (/tenant|organisation/i.test(message)) {
      return this.build('XERO_TENANT_ERROR', 'Xero tenant error. Verify your connected organisation.', 400, err);
    }
    return this.build('XERO_ERROR', message, HttpStatus.INTERNAL_SERVER_ERROR, err);
  }

  private build(code: string, message: string, status: number, err: unknown): XeroErrorResponse {
    return {
      success: false,
      code,
      message,
      guide: `https://developer.xero.com/documentation/api/accounting/overview`,
      status,
      ...(this.debug ? { originalError: String(err) } : {}),
    };
  }
}
