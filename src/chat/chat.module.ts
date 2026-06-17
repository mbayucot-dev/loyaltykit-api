import { Module } from "@nestjs/common";
import { GatewaysModule } from "@/gateways/gateways.module";
import { ChatController } from "./chat.controller";
import { ChatService } from "./chat.service";

@Module({
  imports: [GatewaysModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
