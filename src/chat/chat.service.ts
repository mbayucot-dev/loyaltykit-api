import { Injectable } from "@nestjs/common";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { EventsGateway } from "@/gateways/events.gateway";
import { NotFoundError, ValidationError } from "@/common/errors/domain.error";
import type { SendMessageDto } from "./dto/send-message.dto";

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly gateway: EventsGateway,
  ) {}

  /** Staff users in the tenant the current user can chat with (everyone except self). */
  listUsers(currentUserId: string) {
    const { tenantId } = this.tenant.require();
    return this.prisma.user.findMany({
      where: { tenantId, id: { not: currentUserId } },
      select: { id: true, email: true, name: true, role: true },
      orderBy: [{ name: "asc" }, { email: "asc" }],
    });
  }

  /** A page of the 1:1 thread (newest first), cursor-paginated for long histories. Pass the
   *  oldest loaded message id as `before` to fetch older messages. Marks the other party's
   *  messages as read. Returns `{ messages, nextCursor }` (nextCursor = load-earlier cursor). */
  async thread(currentUserId: string, withUserId: string, before?: string, limit = 30) {
    const { tenantId } = this.tenant.require();
    const take = Math.min(Math.max(limit, 1), 100);

    await this.prisma.chatMessage.updateMany({
      where: { tenantId, senderId: withUserId, recipientId: currentUserId, readAt: null },
      data: { readAt: new Date() },
    });

    const messages = await this.prisma.chatMessage.findMany({
      where: {
        tenantId,
        OR: [
          { senderId: currentUserId, recipientId: withUserId },
          { senderId: withUserId, recipientId: currentUserId },
        ],
      },
      orderBy: { createdAt: "desc" },
      take,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    });

    const nextCursor = messages.length === take ? messages[messages.length - 1].id : null;
    return { messages, nextCursor };
  }

  /** Unread message counts for the current user — total + per-sender (for badges). */
  async unread(currentUserId: string) {
    const { tenantId } = this.tenant.require();
    const where = { tenantId, recipientId: currentUserId, readAt: null };
    const total = await this.prisma.chatMessage.count({ where });
    const grouped = await this.prisma.chatMessage.groupBy({
      by: ["senderId"],
      where,
      _count: { _all: true },
    });
    const byUser: Record<string, number> = {};
    for (const g of grouped) byUser[g.senderId] = g._count._all;
    return { total, byUser };
  }

  async send(currentUserId: string, dto: SendMessageDto) {
    const { tenantId } = this.tenant.require();
    if (dto.recipientId === currentUserId) throw new ValidationError("Cannot message yourself");

    const recipient = await this.prisma.user.findFirst({
      where: { id: dto.recipientId, tenantId },
    });
    if (!recipient) throw new NotFoundError("Recipient not found");

    const message = await this.prisma.chatMessage.create({
      data: { tenantId, senderId: currentUserId, recipientId: dto.recipientId, body: dto.body },
    });

    // Real-time push to both ends of the conversation.
    this.gateway.emitToUser(dto.recipientId, "chat:message", message);
    this.gateway.emitToUser(currentUserId, "chat:message", message);
    return message;
  }
}
