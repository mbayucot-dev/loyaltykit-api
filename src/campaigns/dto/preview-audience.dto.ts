import { z } from "zod";
import { createZodDto } from "nestjs-zod";

// Ad-hoc audience preview — works before a campaign is saved.
export const previewAudienceSchema = z.object({
  minAge: z.number().int().min(0).max(150).nullable().optional(),
  maxAge: z.number().int().min(0).max(150).nullable().optional(),
  birthMonth: z.number().int().min(1).max(12).nullable().optional(),
});

export class PreviewAudienceDto extends createZodDto(previewAudienceSchema) {}
