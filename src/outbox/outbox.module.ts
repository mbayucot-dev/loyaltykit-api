import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { GatewaysModule } from "@/gateways/gateways.module";
import { OUTBOX_QUEUE } from "./outbox.constants";
import { OutboxRelay } from "./outbox-relay.service";
import { OutboxProcessor } from "./outbox.processor";

@Module({
  imports: [
    BullModule.registerQueue({ name: OUTBOX_QUEUE }),
    GatewaysModule, // provides EventsGateway for the processor
  ],
  providers: [OutboxRelay, OutboxProcessor],
})
export class OutboxModule {}
