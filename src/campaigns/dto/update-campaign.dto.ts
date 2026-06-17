import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { CampaignFrequency } from "@/generated/prisma/client";

export const updateCampaignSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  frequency: z.nativeEnum(CampaignFrequency).optional(),
  minAge: z.number().int().min(0).max(150).nullable().optional(),
  maxAge: z.number().int().min(0).max(150).nullable().optional(),
  birthMonth: z.number().int().min(1).max(12).nullable().optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
  rewardIds: z.array(z.string()).min(1).optional(),
  version: z.number().int().min(0), // optimistic lock
});

export class UpdateCampaignDto extends createZodDto(updateCampaignSchema) {}
