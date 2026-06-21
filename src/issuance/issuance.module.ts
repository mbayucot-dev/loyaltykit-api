import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { LoyaltyModule } from "@/loyalty/loyalty.module";
import { DEAD_LETTER_QUEUE, ISSUANCE_QUEUE } from "./issuance.constants";
import { IssuanceService } from "./issuance.service";
import { IssuanceProcessor } from "./issuance.processor";
import { QueueMetricsService } from "./queue-metrics.service";

@Module({
  imports: [
    BullModule.registerQueue({ name: ISSUANCE_QUEUE }),
    // Dead-letter queue: permanently failed issuance jobs are moved here for inspection.
    // No processor is registered — jobs stay until manually replayed or expired.
    BullModule.registerQueue({ name: DEAD_LETTER_QUEUE }),
    LoyaltyModule,
  ],
  providers: [IssuanceService, IssuanceProcessor, QueueMetricsService],
  exports: [IssuanceService], // used by the campaigns "run now" endpoint
})
export class IssuanceModule {}
