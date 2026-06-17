import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const updateMemberSchema = z.object({
  email: z.string().email().optional(),
  firstName: z.string().max(100).nullable().optional(),
  lastName: z.string().max(100).nullable().optional(),
  birthDate: z.coerce.date().optional(),
});

export class UpdateMemberDto extends createZodDto(updateMemberSchema) {}
