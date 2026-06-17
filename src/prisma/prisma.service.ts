import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Base connection — owns the pool lifecycle. The PrismaService token services inject
// resolves to an RLS-extended view of this instance (see prisma.module.ts).
@Injectable()
export class PrismaBase extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Prisma 7 connects via a driver adapter (no schema-level url). DATABASE_URL is the
    // RLS-enforced app role; statement_timeout rides in the URL. Bound interactive txs:
    // wait up to 5s for a connection, run up to 10s.
    super({
      adapter: new PrismaPg(process.env.DATABASE_URL as string),
      transactionOptions: { maxWait: 5000, timeout: 10000 },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

// What services depend on. At runtime it's PrismaBase + the RLS query extension; the type
// is the base client so existing service code is unchanged.
export type PrismaService = PrismaBase;
// eslint-disable-next-line @typescript-eslint/no-redeclare
export const PrismaService = PrismaBase;
