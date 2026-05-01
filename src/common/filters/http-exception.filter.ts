import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { BusinessException } from '../exceptions/business.exception';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let error: Record<string, unknown> = { type: 'internal' };

    if (exception instanceof BusinessException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message =
        typeof body === 'object' && body !== null && 'message' in body
          ? String((body as { message: string }).message)
          : exception.message;
      error = {
        type: 'business',
        code: exception.code,
        details:
          typeof body === 'object' && body !== null ? body : { message: body },
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
        error = { type: 'http', statusCode: status };
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, unknown>;
        if (Array.isArray(body['message'])) {
          message = (body['message'] as string[]).join(', ');
          error = {
            type: 'validation',
            fields: body['message'],
            statusCode: status,
          };
        } else if (typeof body['message'] === 'string') {
          const details = Object.fromEntries(
            Object.entries(body).filter(
              ([key]) =>
                key !== 'message' && key !== 'error' && key !== 'statusCode',
            ),
          );
          message = body['message'];
          error = {
            type: status === HttpStatus.UNAUTHORIZED ? 'auth' : 'http',
            code: body['error'],
            statusCode: status,
            ...(Object.keys(details).length > 0 && { details }),
          };
        } else {
          message = exception.message;
          error = { type: 'http', body, statusCode: status };
        }
      }
      if (
        status === HttpStatus.UNAUTHORIZED &&
        error['type'] !== 'validation'
      ) {
        error = { type: 'auth', statusCode: status };
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = 'A record with this unique value already exists';
        error = {
          type: 'database',
          code: exception.code,
          meta: exception.meta,
        };
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Record not found';
        error = { type: 'database', code: exception.code };
      } else if (exception.code === 'P2021' || exception.code === 'P2022') {
        this.logger.warn(`Prisma ${exception.code}: ${exception.message}`);
        status = HttpStatus.SERVICE_UNAVAILABLE;
        message =
          'Database schema is missing a required table or column. From portal360-backend run: npm run prisma:migrate:deploy (same DATABASE_URL as the API; use DATABASE_MIGRATION_URL if you use a pooler).';
        if (
          process.env.NODE_ENV !== 'production' &&
          exception.meta &&
          Object.keys(exception.meta).length > 0
        ) {
          message = `${message} Details: ${JSON.stringify(exception.meta)}`;
        }
        error = {
          type: 'database',
          code: exception.code,
          meta: exception.meta,
        };
      } else {
        this.logger.warn(`Prisma ${exception.code}: ${exception.message}`);
        status = HttpStatus.BAD_REQUEST;
        message = 'Database operation failed';
        error = { type: 'database', code: exception.code };
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid data supplied';
      error = { type: 'database', subtype: 'validation' };
    } else if (exception instanceof Error) {
      this.logger.error(
        `${req.method} ${req.url} — ${exception.stack ?? exception.message}`,
      );
      message =
        process.env.NODE_ENV === 'production'
          ? 'Internal server error'
          : exception.message;
      error = {
        type: 'internal',
        ...(process.env.NODE_ENV !== 'production' && {
          stack: exception.stack,
        }),
      };
    }

    response.status(status).json({
      success: false,
      message,
      error,
    });
  }
}
