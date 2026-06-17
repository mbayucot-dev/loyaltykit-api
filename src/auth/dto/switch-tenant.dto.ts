import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const switchTenantSchema = z.object({
  tenantId: z.string().min(1),
});

export class SwitchTenantDto extends createZodDto(switchTenantSchema) {}
