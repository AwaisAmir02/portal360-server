import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Request } from 'express';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: { userId: string } }>();
    const start = Date.now();
    const { method, originalUrl } = req;
    return next.handle().pipe(
      tap({
        next: () => {
          const res = context
            .switchToHttp()
            .getResponse<{ statusCode: number }>();
          this.logger.log({
            msg: 'request_complete',
            method,
            path: originalUrl,
            status: res.statusCode,
            ms: Date.now() - start,
            userId: req.user?.userId,
          });
        },
        error: (err: Error) => {
          this.logger.warn({
            msg: 'request_error',
            method,
            path: originalUrl,
            ms: Date.now() - start,
            userId: req.user?.userId,
            error: err.message,
          });
        },
      }),
    );
  }
}
