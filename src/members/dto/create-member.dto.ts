import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const createMemberSchema = z.object({
  email: z.string().email(),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  birthDate: z.coerce.date(), // accepts "YYYY-MM-DD"
  // pointsBalance is intentionally absent: balance changes ONLY via issuance (LoyaltyService),
  // never from an unaudited client-supplied value. New members start at 0.
});

export class CreateMemberDto extends createZodDto(createMemberSchema) {}
