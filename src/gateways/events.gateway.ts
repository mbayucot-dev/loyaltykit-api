import { OnApplicationShutdown } from "@nestjs/common";
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import type IORedis from "ioredis";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@/prisma/prisma.service";
import { createRedis } from "@/common/redis";

type AppSocket = Socket & { data: { userId: string; tenantId: string } };

// CORS is not set in the decorator (class decorators run before DI, so process.env is the only
// option there). Instead it's applied in afterInit via ConfigService for validated config.
@WebSocketGateway({ namespace: "/events" })
export class EventsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnApplicationShutdown
{
  @WebSocketServer() server: Server;
  private pub?: IORedis;
  private sub?: IORedis;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  // Redis pub/sub adapter so emits fan out to clients connected to *any* instance.
  afterInit(server: Server) {
    // No live socket.io server in test harnesses (createNestApplication without listen).
    if (typeof server?.adapter !== "function") return;

    // Apply validated CORS from ConfigService; can't use DI in the class decorator.
    const origin = this.config.getOrThrow<string>("FRONTEND_URL");
    if ((server as any).engine?.opts) {
      (server as any).engine.opts.cors = { origin, credentials: true };
    }

    this.pub = createRedis(this.config.getOrThrow("REDIS_URL"));
    this.sub = this.pub.duplicate();
    server.adapter(createAdapter(this.pub, this.sub));
  }

  async onApplicationShutdown() {
    await Promise.allSettled([this.pub?.quit(), this.sub?.quit()]);
  }

  async handleConnection(client: AppSocket) {
    const token = client.handshake.auth?.token;
    if (!token) {
      client.disconnect();
      return;
    }

    try {
      const payload = this.jwt.verify(token, { secret: this.config.getOrThrow("JWT_SECRET") });

      // Reject connections for soft-deleted tenants — same gate as HTTP JWT validation.
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: payload.tenantId },
        select: { deletedAt: true },
      });
      if (!tenant || tenant.deletedAt) {
        client.disconnect();
        return;
      }

      client.data.userId = payload.sub;
      client.data.tenantId = payload.tenantId;
      client.join(`tenant:${payload.tenantId}`);
      client.join(`user:${payload.sub}`); // direct channel for 1:1 chat
    } catch {
      client.disconnect();
    }
  }

  handleDisconnect(_client: AppSocket) {}

  // Called by background workers to push real-time updates to a tenant.
  emitToTenant(tenantId: string, event: string, payload: unknown) {
    this.server.to(`tenant:${tenantId}`).emit(event, payload);
  }

  // Push to a single user's direct channel (used by 1:1 chat).
  emitToUser(userId: string, event: string, payload: unknown) {
    this.server.to(`user:${userId}`).emit(event, payload);
  }
}
