import { Body, Controller, Get, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { CurrentUser, type AuthUser } from "@/auth/current-user.decorator";
import { ChatService } from "./chat.service";
import { SendMessageDto } from "./dto/send-message.dto";

@ApiTags("chat")
@ApiBearerAuth()
@Controller({ path: "chat", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get("users")
  @ApiOperation({ summary: "List staff users in the tenant to chat with" })
  listUsers(@CurrentUser() user: AuthUser) {
    return this.chat.listUsers(user.id);
  }

  @Get("unread")
  @ApiOperation({ summary: "Unread message counts (total + per-sender)" })
  unread(@CurrentUser() user: AuthUser) {
    return this.chat.unread(user.id);
  }

  @Get("messages")
  @ApiQuery({ name: "withUserId", required: true })
  @ApiQuery({
    name: "before",
    required: false,
    description: "Oldest loaded message id (load earlier)",
  })
  @ApiQuery({ name: "limit", required: false, example: 30 })
  @ApiOperation({ summary: "Get a page of the 1:1 thread (newest first, cursor-paginated)" })
  thread(
    @CurrentUser() user: AuthUser,
    @Query("withUserId") withUserId: string,
    @Query("before") before?: string,
    @Query("limit") limit = "30",
  ) {
    return this.chat.thread(user.id, withUserId, before, Number(limit));
  }

  @Post("messages")
  @ApiOperation({ summary: "Send a direct message (also pushed in real time)" })
  send(@CurrentUser() user: AuthUser, @Body() dto: SendMessageDto) {
    return this.chat.send(user.id, dto);
  }
}
