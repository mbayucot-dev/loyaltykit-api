import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const updateRewardSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  pointsValue: z.number().int().positive().nullable().optional(),
  voucherValue: z.string().max(200).nullable().optional(),
  merchant: z.string().max(200).nullable().optional(),
  validFrom: z.coerce.date().optional(),
  validTo: z.coerce.date().optional(),
  version: z.number().int().min(0), // required for optimistic locking
});

export class UpdateRewardDto extends createZodDto(updateRewardSchema) {}
