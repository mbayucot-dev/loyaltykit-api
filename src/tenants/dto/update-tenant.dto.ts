import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const updateTenantSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  logoUrl: z.string().url().nullable().optional(),
});

export class UpdateTenantDto extends createZodDto(updateTenantSchema) {}
