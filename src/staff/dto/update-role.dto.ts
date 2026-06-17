import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { Role } from "@/generated/prisma/client";

export const updateRoleSchema = z.object({
  role: z.nativeEnum(Role),
});

export class UpdateRoleDto extends createZodDto(updateRoleSchema) {}
