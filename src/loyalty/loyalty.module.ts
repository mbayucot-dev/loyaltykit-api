import { Module } from "@nestjs/common";
import { LoyaltyService } from "./loyalty.service";

// Owns all Member.pointsBalance mutation (issuance deltas + daily reconciliation).
@Module({
  providers: [LoyaltyService],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
