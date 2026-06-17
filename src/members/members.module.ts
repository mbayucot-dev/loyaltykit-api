import { Module } from "@nestjs/common";
import { MembersController } from "./members.controller";
import { MembersService } from "./members.service";
import { IdempotencyInterceptor } from "@/common/interceptors/idempotency.interceptor";

@Module({
  controllers: [MembersController],
  providers: [MembersService, IdempotencyInterceptor],
})
export class MembersModule {}
