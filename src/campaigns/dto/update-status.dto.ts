import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { CampaignStatus } from "@/generated/prisma/client";

export const updateCampaignStatusSchema = z.object({
  status: z.nativeEnum(CampaignStatus),
  version: z.number().int().min(0),
});

export class UpdateCampaignStatusDto extends createZodDto(updateCampaignStatusSchema) {}
