import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { LoyaltyModule } from "@/loyalty/loyalty.module";
import { ISSUANCE_QUEUE } from "./issuance.constants";
import { IssuanceService } from "./issuance.service";
import { IssuanceProcessor } from "./issuance.processor";

@Module({
  imports: [BullModule.registerQueue({ name: ISSUANCE_QUEUE }), LoyaltyModule],
  providers: [IssuanceService, IssuanceProcessor],
  exports: [IssuanceService], // used by the campaigns "run now" endpoint
})
export class IssuanceModule {}
