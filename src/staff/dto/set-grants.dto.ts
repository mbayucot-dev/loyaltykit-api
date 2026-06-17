import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { GrantEffect } from "@/generated/prisma/client";

export const setGrantsSchema = z.object({
  grants: z
    .array(
      z.object({
        action: z.enum(["create", "read", "update", "delete", "manage"]),
        subject: z.enum(["Member", "Reward", "Campaign", "RewardTransaction", "User"]),
        effect: z.nativeEnum(GrantEffect),
      }),
    )
    .max(100),
});

export class SetGrantsDto extends createZodDto(setGrantsSchema) {}
