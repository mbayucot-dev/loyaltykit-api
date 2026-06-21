import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { CampaignFrequency } from "@/generated/prisma/client";

export const createCampaignSchema = z
  .object({
    name: z.string().min(1).max(200),
    frequency: z.nativeEnum(CampaignFrequency),
    minAge: z.number().int().min(0).max(150).nullable().optional(),
    maxAge: z.number().int().min(0).max(150).nullable().optional(),
    birthMonth: z.number().int().min(1).max(12).nullable().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    rewardIds: z.array(z.string()).min(1, "Attach at least one reward"),
  })
  .superRefine((v, ctx) => {
    if (v.endsAt <= v.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endsAt"],
        message: "endsAt must be after startsAt",
      });
    }
    if (v.minAge != null && v.maxAge != null && v.maxAge < v.minAge) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maxAge"],
        message: "maxAge must be >= minAge",
      });
    }
  });

export class CreateCampaignDto extends createZodDto(createCampaignSchema) {}
