import { z } from "zod";
import { createZodDto } from "nestjs-zod";
import { RewardType } from "@/generated/prisma/client";

export const createRewardSchema = z
  .object({
    name: z.string().min(1).max(200),
    type: z.nativeEnum(RewardType),
    pointsValue: z.number().int().positive().optional(),
    voucherValue: z.string().max(200).optional(),
    merchant: z.string().max(200).optional(),
    validFrom: z.coerce.date(),
    validTo: z.coerce.date(),
  })
  .superRefine((v, ctx) => {
    if (v.type === RewardType.POINTS && v.pointsValue == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pointsValue"],
        message: "pointsValue is required for POINTS rewards",
      });
    }
    if (v.type === RewardType.VOUCHER && !v.voucherValue) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["voucherValue"],
        message: "voucherValue is required for VOUCHER rewards",
      });
    }
    if (v.validTo <= v.validFrom) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["validTo"],
        message: "validTo must be after validFrom",
      });
    }
  });

export class CreateRewardDto extends createZodDto(createRewardSchema) {}
