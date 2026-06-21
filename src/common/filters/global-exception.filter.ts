import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { Request, Response } from "express";
import * as Sentry from "@sentry/node";
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  TransitionError,
  ValidationError,
} from "@/common/errors/domain.error";

// Consistent, machine-readable error envelope across the whole API.
type ErrorBody = {
  statusCode: number;
  code: string; // stable, machine-readable (the error class name)
  message: string | string[];
  path: string;
  timestamp: string;
  requestId?: string;
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();

    const base = (status: number, message: string | string[], code: string): ErrorBody => ({
      statusCode: status,
      code,
      message,
      path: req?.url,
      timestamp: new Date().toISOString(),
      requestId: req?.id, // set by pino-http — ties the error to its request log
    });

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === "string" ? body : ((body as any).message ?? exception.message);
      const envelope = base(status, message, exception.name);
      // Preserve extra fields (e.g. Zod's `errors` array) without losing the envelope.
      return res
        .status(status)
        .json(
          typeof body === "object"
            ? { ...envelope, ...body, statusCode: status, code: exception.name }
            : envelope,
        );
    }

    if (exception instanceof DomainError) {
      const status = this.domainStatus(exception);
      return res.status(status).json(base(status, exception.message, exception.name));
    }

    // Unknown — report to Sentry (no-op without DSN), log the stack, never leak internals.
    Sentry.captureException(exception);
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json(base(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error", "InternalServerError"));
  }

  private domainStatus(e: DomainError): number {
    if (e instanceof NotFoundError) return HttpStatus.NOT_FOUND;
    if (e instanceof ConflictError) return HttpStatus.CONFLICT;
    if (e instanceof TransitionError) return HttpStatus.UNPROCESSABLE_ENTITY;
    if (e instanceof ForbiddenError) return HttpStatus.FORBIDDEN;
    if (e instanceof ValidationError) return HttpStatus.BAD_REQUEST;
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }
}
