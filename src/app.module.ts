import { MiddlewareConsumer, Module, NestModule, RequestMethod } from "@nestjs/common";
import { MetricsAuthMiddleware } from "./metrics/metrics-auth.middleware";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { APP_FILTER, APP_GUARD, APP_PIPE } from "@nestjs/core";
import { ZodValidationPipe } from "nestjs-zod";
import { ThrottlerModule, ThrottlerGuard } from "@nestjs/throttler";
import { ThrottlerStorageRedisService } from "@nest-lab/throttler-storage-redis";
import { ScheduleModule } from "@nestjs/schedule";
import { BullModule } from "@nestjs/bullmq";
import { ClsModule } from "nestjs-cls";
import { LoggerModule } from "nestjs-pino";
import { createRedis, redisOptions } from "./common/redis";
import { validateEnv } from "./config/env.validation";
import { PrismaModule } from "./prisma/prisma.module";
import { TenantModule } from "./common/cls/tenant.module";
import { GlobalExceptionFilter } from "./common/filters/global-exception.filter";
import { AuthModule } from "./auth/auth.module";
import { MembersModule } from "./members/members.module";
import { RewardsModule } from "./rewards/rewards.module";
import { CampaignsModule } from "./campaigns/campaigns.module";
import { TransactionsModule } from "./transactions/transactions.module";
import { TenantsModule } from "./tenants/tenants.module";
import { ChatModule } from "./chat/chat.module";
import { CaslModule } from "./casl/casl.module";
import { StaffModule } from "./staff/staff.module";
import { IssuanceModule } from "./issuance/issuance.module";
import { LoyaltyModule } from "./loyalty/loyalty.module";
import { GatewaysModule } from "./gateways/gateways.module";
import { HealthModule } from "./health/health.module";
import { OutboxModule } from "./outbox/outbox.module";
import { AuditModule } from "./audit/audit.module";
import { CacheModule } from "./cache/cache.module";
import { MetricsModule } from "./metrics/metrics.module";
import { FeatureFlagsModule } from "./feature-flags/feature-flags.module";

@Module({
  imports: [
    // `validate` fails the app fast on missing/invalid env (see config/env.validation.ts).
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          transport:
            config.get("NODE_ENV") === "production"
              ? undefined
              : { target: "pino-pretty", options: { singleLine: true } },
          level: config.get("LOG_LEVEL", "info"),
          redact: ["req.headers.authorization", 'req.headers["idempotency-key"]'],
          autoLogging: { ignore: (req) => req.url === "/api/health" },
        },
      }),
    }),
    ClsModule.forRoot({ global: true, middleware: { mount: true } }),
    // Redis-backed rate limiting so the limit is enforced across all instances.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isTest = config.get("NODE_ENV") === "test";
        return {
          throttlers: [{ ttl: 60_000, limit: 100 }],
          // In test envs: omit the Redis storage entirely so no connection is created.
          // ThrottlerStorageRedisService connects in its constructor and holds the handle even
          // when throttling is skipped — this prevents open-handle failures in Jest e2e suites.
          ...(!isTest && {
            storage: new ThrottlerStorageRedisService(createRedis(config.getOrThrow("REDIS_URL"))),
          }),
          skipIf: () => isTest,
        };
      },
    }),
    ScheduleModule.forRoot(),
    BullModule.forRootAsync({
      inject: [ConfigService],
      // maxRetriesPerRequest must be null for BullMQ connections — BullMQ manages its own
      // per-command retry logic internally and breaks when ioredis retries at the client level.
      useFactory: (config: ConfigService) => ({
        connection: redisOptions(config.getOrThrow("REDIS_URL"), { maxRetriesPerRequest: null }),
      }),
    }),
    PrismaModule,
    TenantModule,
    MetricsModule,
    FeatureFlagsModule,
    AuditModule,
    CacheModule,
    AuthModule,
    GatewaysModule,
    MembersModule,
    RewardsModule,
    CampaignsModule,
    TransactionsModule,
    TenantsModule,
    ChatModule,
    CaslModule,
    StaffModule,
    IssuanceModule,
    LoyaltyModule,
    HealthModule,
    OutboxModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Global validation: any @Body/@Query/@Param typed as a createZodDto class is validated.
    { provide: APP_PIPE, useClass: ZodValidationPipe },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Wildcard route so the middleware's own URL check handles the /metrics path matching,
    // regardless of whether the global prefix shifts it to /api/metrics.
    consumer
      .apply(MetricsAuthMiddleware)
      .forRoutes({ path: "*", method: RequestMethod.GET });
  }
}
