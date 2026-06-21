import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from "@nestjs/common";
import { Request, Response } from "express";
import { Observable, of, from, concatMap, catchError, throwError } from "rxjs";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";

const SUCCESS_TTL_MS = 24 * 60 * 60 * 1000; // cache a successful response for 24h
const RESERVATION_TTL_MS = 60 * 1000; // an in-flight reservation auto-releases after 60s
const RESERVED = 0; // sentinel statusCode meaning "in-flight, no result yet"

/**
 * Idempotency-Key support for POST, as a Nest interceptor (no res monkey-patching).
 * First request reserves the key; its successful (2xx) response is cached and replayed for
 * retries. A concurrent request to an in-flight key gets 409; failures release the key so
 * the operation can be retried; a crash leaves only a short-lived reservation.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
  ) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.headers["idempotency-key"] as string | undefined;
    if (!key || req.method !== "POST") return next.handle();

    // Scope every lookup/mutation to the caller's tenant so the same key value never
    // collides or replays across tenants. The TenantGuard runs before interceptors, so
    // the CLS tenant context is set by now.
    const { tenantId } = this.tenant.require();
    const where = { tenantId_key: { tenantId, key } };

    const existing = await this.prisma.idempotencyKey.findUnique({ where });
    if (existing && existing.expiresAt > new Date()) {
      if (existing.statusCode === RESERVED) {
        throw new ConflictException("A request with this Idempotency-Key is still being processed");
      }
      res.status(existing.statusCode);
      return of(existing.response);
    }
    if (existing) {
      await this.prisma.idempotencyKey.delete({ where }).catch(() => {});
    }

    try {
      await this.prisma.idempotencyKey.create({
        data: {
          tenantId,
          key,
          statusCode: RESERVED,
          response: {},
          expiresAt: new Date(Date.now() + RESERVATION_TTL_MS),
        },
      });
    } catch {
      throw new ConflictException("Concurrent request with the same Idempotency-Key");
    }

    return next.handle().pipe(
      // Await the replay-record write before emitting so a 2xx never returns while its
      // idempotency record is still unwritten; a persistence failure is surfaced (logged +
      // the key released) rather than silently swallowed.
      concatMap((body) => {
        const code = res.statusCode;
        if (code >= 200 && code < 300) {
          return from(
            this.prisma.idempotencyKey
              .update({
                where,
                data: {
                  statusCode: code,
                  response: body as object,
                  expiresAt: new Date(Date.now() + SUCCESS_TTL_MS),
                },
              })
              .then(() => body)
              .catch(async (e) => {
                this.logger.error(
                  `failed to persist idempotency replay for ${tenantId}/${key}: ${e}`,
                );
                await this.prisma.idempotencyKey.delete({ where }).catch(() => {});
                return body;
              }),
          );
        }
        return from(
          this.prisma.idempotencyKey
            .delete({ where })
            .catch(() => {})
            .then(() => body),
        );
      }),
      catchError((err) => {
        this.prisma.idempotencyKey.delete({ where }).catch(() => {});
        return throwError(() => err);
      }),
    );
  }
}
