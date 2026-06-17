import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const impersonateSchema = z.object({
  userId: z.string().min(1),
  // Required audit trail for the support session — non-empty so every impersonation is justified.
  reason: z.string().trim().min(1),
});

export class ImpersonateDto extends createZodDto(impersonateSchema) {}
