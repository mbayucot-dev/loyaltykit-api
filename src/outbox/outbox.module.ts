import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { GatewaysModule } from "@/gateways/gateways.module";
import { DEAD_LETTER_QUEUE, OUTBOX_QUEUE } from "./outbox.constants";
import { OutboxRelay } from "./outbox-relay.service";
import { OutboxProcessor } from "./outbox.processor";

@Module({
  imports: [
    BullModule.registerQueue({ name: OUTBOX_QUEUE }),
    // Dead-letter queue: permanently failed outbox jobs are moved here for inspection.
    BullModule.registerQueue({ name: DEAD_LETTER_QUEUE }),
    GatewaysModule, // provides EventsGateway for the processor
  ],
  providers: [OutboxRelay, OutboxProcessor],
})
export class OutboxModule {}
