import { Global, Module } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { PrismaBase, PrismaService } from "./prisma.service";
import { rlsExtension } from "./rls.extension";

// Internal token for the raw connection (manages the pool lifecycle).
const PRISMA_BASE = Symbol("PRISMA_BASE");

@Global()
@Module({
  providers: [
    { provide: PRISMA_BASE, useClass: PrismaBase },
    {
      // What everyone injects: the base connection extended with the RLS tenant filter.
      provide: PrismaService,
      useFactory: (base: PrismaBase, cls: ClsService) =>
        base.$extends(rlsExtension(cls)) as unknown as PrismaService,
      inject: [PRISMA_BASE, ClsService],
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
